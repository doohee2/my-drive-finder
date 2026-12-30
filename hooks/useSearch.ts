import { useMemo } from "react";
import { CachedRow } from "./useDriveSync";

export function useSearch(
  data: CachedRow[],
  query: string,
  excludeQuery: string,
  excludeEnabled: boolean
) {
  // 데이터가 변경될 때만 행별 검색 문자열을 1회 사전 색인 (타이핑 시 직렬화 비용 제거)
  const indexedData = useMemo(() => {
    return data.map((row) => ({
      row,
      searchStr: Object.entries(row)
        .filter(([key]) => !key.startsWith("_"))
        .map(([, val]) => String(val))
        .join(" ")
        .toLowerCase(),
    }));
  }, [data]);

  return useMemo(() => {
    if (!query.trim()) return [];

    const includeTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const excludeTokens = excludeEnabled
      ? excludeQuery.toLowerCase().split(/\s+/).filter(Boolean)
      : [];

    const matched: CachedRow[] = [];
    for (let i = 0; i < indexedData.length; i++) {
      const { row, searchStr } = indexedData[i];

      let hasAllIncludes = true;
      for (let j = 0; j < includeTokens.length; j++) {
        if (!searchStr.includes(includeTokens[j])) {
          hasAllIncludes = false;
          break;
        }
      }
      if (!hasAllIncludes) continue;

      if (excludeTokens.length > 0) {
        let hasExclude = false;
        for (let j = 0; j < excludeTokens.length; j++) {
          if (searchStr.includes(excludeTokens[j])) {
            hasExclude = true;
            break;
          }
        }
        if (hasExclude) continue;
      }

      matched.push(row);
    }

    return matched;
  }, [indexedData, query, excludeQuery, excludeEnabled]);
}
