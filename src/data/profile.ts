import type { Profile } from "../types/profile";

export const profile: Profile = {
  sidebar: {
    name: "Qinkun",
    tagline: "「为人生的意义和世界的未来而学习和创造」",
  },
  about: [
    "Hi，我是 Qinkun W，你可以叫我 Qinkun，本科和硕士都在同济学习理工科。",
    "梦想是创造所有人都在使用的产品。",
  ],
  internships: [
    {
      company: "字节跳动",
      role: "AI产品实习",
      summary: "参与抖音AI工作台建设",
      logo: "/companies/bytedance.png",
    },
    {
      company: "腾讯音乐",
      role: "AI产品实习",
      summary: "参与喜马拉雅首页个性化推荐内容Agent Flow设计",
      logo: "/companies/tme.png",
    },
  ],
  projects: [
    {
      name: "MoonCode App",
      summary: "一款AI Coding远程控制产品",
      highlights: [
        "AppStore 大陆区软件与开发工具 最高排名 #28，进 5 国排行榜前200",
        "累计用户2000+",
      ],
      logo: "/projects/mooncode.webp",
      link: "https://apps.apple.com/cn/app/kimicode-mobile/id6813777141",
    },
    {
      name: "取舍相册 App",
      summary: "一款相册清理产品",
      logo: "/projects/qushe.jpg",
      link: "https://apps.apple.com/cn/app/id6759721014",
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
