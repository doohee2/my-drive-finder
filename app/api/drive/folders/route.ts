import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { google, drive_v3 } from "googleapis";
import { isGoogleUnauthorizedError } from "@/lib/driveApi";

const MAX_FOLDER_PAGES = 20;

export async function GET() {
  const session = await auth();

  if (!session || !session.accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: session.accessToken });

    const drive = google.drive({ version: "v3", auth: oauth2Client });

    // Fetch all folders owned by the user (exclude shared folders) with pagination
    const folders: drive_v3.Schema$File[] = [];
    let pageToken: string | undefined;
    let pageCount = 0;

    do {
      const response = await drive.files.list({
        q: "mimeType='application/vnd.google-apps.folder' and trashed=false and 'me' in owners",
        fields: "nextPageToken, files(id, name, parents)",
        orderBy: "name",
        pageSize: 1000,
        pageToken,
      });

      if (response.data.files) {
        folders.push(...response.data.files);
      }
      pageToken = response.data.nextPageToken ?? undefined;
      pageCount++;
    } while (pageToken && pageCount < MAX_FOLDER_PAGES);

    // Build a map for quick lookup
    const folderMap = new Map(folders.map(f => [f.id, f]));

    // Resolve paths
    const foldersWithPaths = folders.map(folder => {
      const pathNames = [folder.name];
      let currentParentId = folder.parents?.[0];

      // Traverse up to 5 levels to prevent infinite loops and excessive depth
      let depth = 0;
      while (currentParentId && depth < 5) {
        const parentFolder = folderMap.get(currentParentId);
        if (parentFolder) {
          pathNames.unshift(parentFolder.name);
          currentParentId = parentFolder.parents?.[0];
        } else {
          // Parent not found in the fetched list, assume it's the root (My Drive)
          pathNames.unshift("내 드라이브");
          break;
        }
        depth++;
      }

      return {
        id: folder.id,
        name: folder.name,
        path: pathNames.join(" / "),
        parentId: folderMap.has(folder.parents?.[0] || "") ? folder.parents![0] : "root",
      };
    });

    // Sort by path alphabetically
    foldersWithPaths.sort((a, b) => a.path.localeCompare(b.path));

    return NextResponse.json({ folders: foldersWithPaths });
  } catch (error: unknown) {
    console.error("Error fetching drive folders:", error);
    if (isGoogleUnauthorizedError(error)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json(
      { error: "요청을 처리할 수 없습니다." },
      { status: 500 }
    );
  }
}
