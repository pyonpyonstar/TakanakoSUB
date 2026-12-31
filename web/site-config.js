// TakanakoSUB 網頁版設定檔（日後新增贊助連結只要編輯此檔即可）
window.TAKANAKO_WEB_CONFIG = {
  appName: 'TakanakoSUB',
  subtitleTagline: '手機與電腦免安裝・直接看官方 YouTube 原片配外掛字幕',
  repoUrl: 'https://github.com/pyonpyonstar/TakanakoSUB',

  defaultSettings: {
    enabled: true,
    fontSizePercent: 100,
    textColor: '#ffffff',
    bottomPercent: 10,
    bgOpacity: 68,
    textOutline: 'outline', // 'none' | 'shadow' | 'outline'
    fontBold: false,
  },

  colorPresets: [
    { label: '純白', value: '#ffffff' },
    { label: '暖黃', value: '#ffe066' },
    { label: '淺青', value: '#72efdd' },
    { label: '亮綠', value: '#9ef01a' },
    { label: '柔粉', value: '#ffafcc' },
  ],

  // 贊助管道設定
  donations: {
    headline: '支持 TakanakoSUB 持續更新',
    message: '本網頁播放器、瀏覽器擴充套件與字幕庫皆由作者免費維護。如果這些中文字幕讓你看片更開心，歡迎請作者喝杯飲料支持後續翻譯與功能更新！',
    methods: [
      {
        id: 'ecpay-donate',
        name: '綠界科技 ECPay 贊助',
        description: '支援台灣信用卡、超商代碼、ATM 與行動支付',
        url: 'https://p.ecpay.com.tw/C9EB04E',
        badge: '台灣推薦',
        enabled: true,
      },
      {
        id: 'intl-donate',
        name: '海外贊助（Ko-fi / PayPal）',
        description: '支援 PayPal 與國際信用卡（免平台抽成）',
        url: '',
        badge: '海外推薦',
        enabled: false,
      },
    ],
    qrCode: {
      enabled: true,
      imagePath: './donate-qr.png',
      label: '掃描綠界 QR Code 支持作者',
    },
  },
};
