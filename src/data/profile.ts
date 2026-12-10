import type { Profile } from "../types/profile";

export const profile: Profile = {
  sidebar: {
    name: "Qinkun",
    tagline: "「单纯只想把日子过得不浪费」",
  },
  about: [
    "Hi，我是 Qinkun W，你可以叫我 Qinkun，本科和硕士都在同济学习理工科。",
    "梦想是创造所有人都在使用的产品。",
  ],
  internships: [
    {
      company: "字节跳动",
      role: "AI产品实习",
      period: "2026.07 - 2026.10",
      summary: "参与抖音AI工作台建设",
      logo: "/companies/bytedance.png",
    },
    {
      company: "腾讯音乐",
      role: "AI产品实习",
      period: "2026.04 - 2026.07",
      summary: "参与喜马拉雅首页个性化推荐内容Agent Flow设计",
      logo: "/companies/tme.png",
    },
  ],
  projects: [
    {
      name: "MoonCode App",
      period: "2026.10 - 至今",
      status: "iOS 已上架",
      tagline: "独立负责人",
      summary: "一款AI Coding远程控制产品",
      highlights: [
        "AppStore 大陆区软件与开发工具 最高排名 #28，进 5 国排行榜前200",
        "累计用户2000+",
      ],
      tags: ["iOS", "AI Coding", "远程控制", "独立开发"],
      logo: "/projects/mooncode.png",
    },
    {
      name: "取舍相册 App",
      period: "2026.03 - 至今",
      status: "iOS 已上架",
      tagline: "独立负责人",
      summary: "一款相册清理产品",
      tags: ["iOS", "相册清理", "交互设计", "本地隐私"],
      logo: "/projects/qushe.jpg",
    },
  ],
  contact: {
    description: "欢迎交流，向我发邮件以获取正式简历。",
    email: "qkunio@163.com",
    github: {
      label: "@Qkunio",
      href: "https://github.com/Qkunio",
    },
  },
};
