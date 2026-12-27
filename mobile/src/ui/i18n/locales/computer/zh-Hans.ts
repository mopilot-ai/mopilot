// The words of the sheet behind the connection line: Simplified Chinese. The same keys as the English file.
import type en from './en';

export default {
  details: '详情',
  lost: '这部手机断开了连接，正在重试。恢复之前，你的消息会留在这里。',
  noInternet: '这部手机没有网络。你的消息会留在这里，恢复后自动发送。',
  notAnswering: '已连接，但它没有回应。可能正忙，手机会继续询问。',
  asleep: '它已休眠。唤醒后会继续，等待中的消息也会发送。',
  asleepSince: '从 {{time}} 起休眠。唤醒后会继续，等待中的消息也会发送。',
  away: '那边的 MoPilot 可能已关闭，或没有网络。等待中的消息稍后发送。',
  awaySince: '上次在线：{{time}}。那边的 MoPilot 可能已关闭，或没有网络。',
  tryNow: '立即重试',
  trying: '正在重试…',
  keepAwake: '让这台电脑保持唤醒',
  keepAwakeHow: '在电脑上打开：设置 › 连接 › 保持这台 Mac 唤醒。',
  troubleshoot: '故障排查',
  log: '连接日志',
  settings: '电脑设置',
} satisfies Record<keyof typeof en, string>;
