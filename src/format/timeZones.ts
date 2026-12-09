export const zoneLabels: Record<string, string> = {
  'Asia/Shanghai': '北京时间（上海）',
  'Etc/GMT-8': '北京时间（计算器）',
  UTC: '世界标准时间',
  'Asia/Hong_Kong': '香港',
  'Asia/Tokyo': '东京',
  'Asia/Taipei': '台北',
  'Europe/London': '伦敦',
  'America/New_York': '纽约',
  'America/Los_Angeles': '洛杉矶',
}
export const availableZones = Intl.supportedValuesOf('timeZone')
