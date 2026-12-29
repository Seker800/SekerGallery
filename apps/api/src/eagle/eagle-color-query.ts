import { Prisma } from '@prisma/client';
import { COLOR_PROCESSOR_VERSION, normalizeHexColor } from './eagle-color-search';
import { compileSearchPredicate, type AssetSearchWhere } from './eagle-search-predicate';
import { joinedPaletteScoreSql } from './eagle-color-sql';

export function hasColorSearch(value: unknown): boolean {
  if (!value || typeof value !== 'object' || value instanceof Date) return false;
  if (Array.isArray(value)) return value.some(hasColorSearch);
  return Object.entries(value).some(
    ([key, child]) => key === 'colorMatch' || hasColorSearch(child),
  );
}
/** A safe superset for hydration and palette preparation; exact boolean groups remain in SQL. */
export function colorCandidateWhere(where: AssetSearchWhere): Prisma.EagleAssetWhereInput {
  const visit = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || value instanceof Date) return value;
    if (Array.isArray(value)) return value.map(visit);
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, child]) => key !== 'colorMatch' && !(key === 'NOT' && hasColorSearch(child)))
        .flatMap(([key, child]) => {
          const mapped = visit(child);
          if (key === 'AND' || key === 'OR') {
            const parts = Array.isArray(mapped) ? mapped : [mapped];
            const empty = (part: unknown) =>
              part !== null && typeof part === 'object' && Object.keys(part).length === 0;
            // Prisma ignores {} inside OR rather than treating it as TRUE.
            // Removing a color predicate must widen the projection, never narrow it.
            if (key === 'OR' && parts.some(empty)) return [];
            if (key === 'AND') {
              const remaining = parts.filter((part) => !empty(part));
              if (!remaining.length) return [];
              return [[key, Array.isArray(mapped) ? remaining : remaining[0]]];
            }
          }
          return [[key, mapped]];
        }),
    );
  };
  return visit(where) as Prisma.EagleAssetWhereInput;
}
function colorsIn(where: unknown, result = new Set<string>()): Set<string> {
  if (!where || typeof where !== 'object' || where instanceof Date) return result;
  if (Array.isArray(where)) {
    for (const child of where) colorsIn(child, result);
    return result;
  }
  for (const [key, child] of Object.entries(where))
    if (key === 'colorMatch') {
      if (typeof child !== 'string') throw new Error('Unsupported search color');
      result.add(normalizeHexColor(child));
    } else colorsIn(child, result);
  return result;
}

/** Keep one row per eligible palette and evaluate only the distance branches it needs. */
export function colorSearchPlan(where: AssetSearchWhere, rankColor?: string) {
  const colors = colorsIn(where);
  if (rankColor) colors.add(normalizeHexColor(rankColor));
  const scores = new Map<string, Prisma.Sql>();
  const columns = [...colors].map((color, index) => {
    const column = Prisma.raw(`score_${index}`);
    scores.set(color, Prisma.sql`palette.${column}`);
    return Prisma.sql`${joinedPaletteScoreSql(color)} AS ${column}`;
  });
  // A left join retains assets with no palette for OR/NOT rules. Materialize the scores
  // once so ranking and predicates cannot evaluate CIEDE2000 twice for the same row.
  const palettes = columns.length
    ? Prisma.sql`WITH color_scores AS MATERIALIZED (
      SELECT asset.id, ${Prisma.join(columns)}
      FROM "EagleAsset" asset
      JOIN "EagleAssetColorAnalysis" analysis ON analysis."assetId"=asset.id AND analysis."ownerId"=asset."ownerId" AND analysis."libraryMode"=asset."libraryMode"
        AND analysis."assetRevision"=asset."mediaRevision" AND analysis."isCurrent" AND analysis.status='COMPLETED'::"EagleColorAnalysisStatus" AND analysis."processorVersion"=${COLOR_PROCESSOR_VERSION}
      JOIN "EagleAssetColorSwatch" first ON first."analysisId"=analysis.id AND first."ownerId"=analysis."ownerId" AND first."libraryMode"=analysis."libraryMode" AND first.rank=0
      LEFT JOIN "EagleAssetColorSwatch" second ON second."analysisId"=analysis.id AND second."ownerId"=analysis."ownerId" AND second."libraryMode"=analysis."libraryMode" AND second.rank=1
      WHERE ${compileSearchPredicate(colorCandidateWhere(where))}
    )`
    : Prisma.empty;
  return {
    with: palettes,
    from: columns.length
      ? Prisma.sql`"EagleAsset" asset LEFT JOIN color_scores palette ON palette.id=asset.id`
      : Prisma.sql`"EagleAsset" asset`,
    where: compileSearchPredicate(where, scores),
    score: rankColor ? scores.get(normalizeHexColor(rankColor))! : Prisma.empty,
  };
}
