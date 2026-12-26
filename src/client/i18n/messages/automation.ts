export const en = {
  'automation.control.label': 'Let commands control this window',
  'automation.control.off': 'Command control is off for this window. Click to switch it on.',
  'automation.control.on': 'Command control is on. This is window {id}. Click to switch it off.',
} as const;

export const zh: Record<keyof typeof en, string> = {
  'automation.control.label': '允许命令控制此窗口',
  'automation.control.off': '此窗口的命令控制已关闭。点击开启。',
  'automation.control.on': '命令控制已开启。当前窗口为 {id}。点击关闭。',
};

export const fr: Record<keyof typeof en, string> = {
  'automation.control.label': 'Autoriser les commandes à piloter cette fenêtre',
  'automation.control.off':
    'Le pilotage par commandes est désactivé pour cette fenêtre. Cliquez pour l’activer.',
  'automation.control.on':
    'Le pilotage par commandes est activé. Fenêtre {id}. Cliquez pour le désactiver.',
};

export const ja: Record<keyof typeof en, string> = {
  'automation.control.label': 'このウィンドウのコマンド操作を許可する',
  'automation.control.off':
    'このウィンドウのコマンド操作はオフです。クリックするとオンになります。',
  'automation.control.on':
    'コマンド操作はオンです。ウィンドウ {id}。クリックするとオフになります。',
};

export const ko: Record<keyof typeof en, string> = {
  'automation.control.label': '이 창을 명령으로 제어하도록 허용',
  'automation.control.off': '이 창의 명령 제어가 꺼져 있습니다. 클릭하면 켜집니다.',
  'automation.control.on': '명령 제어가 켜져 있습니다. 창 {id}. 클릭하면 꺼집니다.',
};

export const zhTW: Record<keyof typeof en, string> = {
  'automation.control.label': '允許指令控制此視窗',
  'automation.control.off': '此視窗的指令控制已關閉。點擊開啟。',
  'automation.control.on': '指令控制已開啟。目前視窗為 {id}。點擊關閉。',
};
