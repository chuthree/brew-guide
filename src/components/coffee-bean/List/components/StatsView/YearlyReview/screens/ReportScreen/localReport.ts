import type { YearlyReportStats } from '@/lib/api/yearlyReport';

const formatWeight = (grams: number): string => {
  if (grams >= 1000) {
    const kg = grams / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(2)} 千克`;
  }
  return `${Math.round(grams)} 克`;
};

const formatCost = (amount: number): string => {
  if (Number.isInteger(amount)) return `${amount}`;
  return amount.toFixed(1).replace(/\.0$/, '');
};

const joinList = (items: string[]): string => items.filter(Boolean).join('、');

/**
 * 在离线或在线报告服务不可用时，基于本年度统计数据生成纯本地年度咖啡报告。
 * 使用 `\n\n` 分段，与在线流式报告和长图导出格式保持一致。
 */
export function buildLocalYearlyReport(
  username: string,
  year: number,
  stats: YearlyReportStats
): string {
  const paragraphs: string[] = [];

  // 第一段：年度总览
  const overviewParts: string[] = [];
  if (stats.beanCount > 0) {
    overviewParts.push(`一共记录了 ${stats.beanCount} 款咖啡豆`);
  }
  if (stats.totalWeight > 0) {
    overviewParts.push(`累计约 ${formatWeight(stats.totalWeight)}`);
  }
  if (stats.brewCount > 0) {
    overviewParts.push(`留下了 ${stats.brewCount} 次冲煮记录`);
  }

  let firstParagraph = `${year} 年，你在杯中走过了一段很踏实的咖啡旅程。`;
  if (overviewParts.length > 0) {
    firstParagraph = `${year} 年，你${overviewParts.join('，')}。`;
  }
  if (stats.totalCost > 0) {
    firstParagraph += `这一年为好豆子投入了 ¥${formatCost(stats.totalCost)}，每一克风味都算得上认真对待。`;
  }
  paragraphs.push(firstParagraph);

  // 第二段：风味与烘焙商偏好
  const tasteSentences: string[] = [];
  if (
    stats.favoriteRoaster &&
    stats.favoriteRoaster !== '未知' &&
    stats.favoriteRoasterCount > 0
  ) {
    tasteSentences.push(
      `在众多烘焙商里，「${stats.favoriteRoaster}」最合你的胃口，全年一共陪伴了你 ${stats.favoriteRoasterCount} 款豆子。`
    );
  }

  const flavorClauses: string[] = [];
  const origins = joinList(stats.topOrigins);
  const varieties = joinList(stats.topVarieties);
  const processes = joinList(stats.topProcesses);

  if (origins) flavorClauses.push(`产地最常落在 ${origins}`);
  if (varieties) flavorClauses.push(`豆种偏爱 ${varieties}`);
  if (processes) flavorClauses.push(`处理法更青睐 ${processes}`);
  if (stats.roastPreference) {
    flavorClauses.push(`整体更倾心于${stats.roastPreference}`);
  }

  if (flavorClauses.length > 0) {
    tasteSentences.push(`从风味版图来看，你的${flavorClauses.join('，')}。`);
  }

  if (tasteSentences.length > 0) {
    paragraphs.push(tasteSentences.join(''));
  }

  // 第三段：冲煮日常与时间印记
  const brewSentences: string[] = [];
  const equipments = joinList(stats.topEquipments);
  if (equipments) {
    brewSentences.push(`日常最顺手的器具是 ${equipments}。`);
  }
  if (
    stats.earliestBrewTime &&
    stats.latestBrewTime &&
    stats.earliestBrewTime !== stats.latestBrewTime
  ) {
    brewSentences.push(
      `你最早在 ${stats.earliestBrewTime} 唤醒过第一杯香气，也曾于 ${stats.latestBrewTime} 在夜色里为自己冲煮。`
    );
  } else if (stats.earliestBrewTime) {
    brewSentences.push(`你在 ${stats.earliestBrewTime} 留下过难忘的一杯。`);
  }
  if (stats.avgRating > 0) {
    brewSentences.push(
      `这一年冲煮的平均评分是 ${stats.avgRating.toFixed(1)} 分，记录本身就是风味最好的注脚。`
    );
  }
  if (brewSentences.length > 0) {
    paragraphs.push(brewSentences.join(''));
  }

  // 第四段：结语
  paragraphs.push(
    `谢谢你把这些日常好好留存下来，${username}。愿下一年，你依然能在每一次注水与品尝里，遇见让自己眼前一亮的好咖啡。`
  );

  return paragraphs.join('\n\n');
}
