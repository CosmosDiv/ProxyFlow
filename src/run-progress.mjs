export function runPhaseText(phase, done, total) {
  const count = Number.isInteger(done) && Number.isInteger(total) && total > 0;
  switch (phase) {
    case 'reading_subs': return '正在读取订阅来源';
    case 'eip': return '正在探测节点出口 IP' + (count ? `（${done}/${total}）` : '');
    case 'intel': return '正在查询第三方 IP 情报' + (count ? `（${done}/${total} 个出口 IP）` : '');
    case 'self': return '正在逐条核对出口信息' + (count ? `（${done}/${total} 条线路）` : '');
    case 'compiling': return '正在编译 YAML';
    default: return '正在后台执行';
  }
}
