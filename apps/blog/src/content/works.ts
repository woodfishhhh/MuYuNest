import type { WorkProjectData, WorkProjectDetail } from "@/types/content";
import { normalizeContentPayload } from "./content-url-normalizer";

const workProjects: WorkProjectData[] = [
  {
    slug: "filetomb",
    name: "FileTomb（文件墓碑）",
    description:
      "面向普通用户与 AI Coding Agent 的安全回收站与文件保质期守卫，让误删可恢复、临时文件自动到期清理。",
    kind: "Tool",
    avatarUrl: "/site-icons/filetomb.svg",
    liveUrl: "https://filetomb.woodfish.site/",
    githubUrl: "https://github.com/woodfishhhh/obituary",
  },
  {
    slug: "blog",
    name: "WoodFishNest",
    description: "三维博客主站，用超立方体把文章、作者和作品入口组织在同一个空间里。",
    kind: "Blog",
    avatarUrl: "/favicon.png",
    liveUrl: "https://blog.woodfish.site/",
    githubUrl: "https://github.com/woodfishhhh/MuYuNest",
  },
  {
    slug: "woodfish-theme",
    name: "Woodfish-Theme",
    description:
      "面向 VS Code、Cursor、Codex、dsh、JetBrains 与 Neovim 的渐变语法高亮与可插件化视觉特效主题套件。",
    kind: "Theme",
    avatarUrl: "/site-icons/woodfish-theme.svg",
    liveUrl: "https://github.com/woodfishhhh/Woodfish-Theme",
    githubUrl: "https://github.com/woodfishhhh/Woodfish-Theme",
  },
  {
    slug: "weather",
    name: "WeatherDemo",
    description: "以黑白留白和克制动效构建的天气探索工作台，兼顾信息密度与阅读节奏。",
    kind: "App",
    avatarUrl: "/site-icons/weather.svg",
    liveUrl: "https://weather.woodfish.site/",
    githubUrl: "https://github.com/woodfishhhh/WeatherDemo",
  },
  {
    slug: "pretext",
    name: "Pretext",
    description: "围绕几何与空间感展开的交互实验，把叙事感放进可触摸的立体结构里。",
    kind: "Lab",
    avatarUrl: "/site-icons/pretext.svg",
    liveUrl: "https://pretext.woodfish.site/",
    githubUrl: "https://github.com/woodfishhhh/Pretext-cube",
  },
  {
    slug: "image-bed",
    name: "木鱼图库",
    description: "自托管图片管理与上传后台，为博客写作流提供图床、CDN 和 Typora 上传链路。",
    kind: "Image Bed",
    avatarUrl: "/site-icons/image-bed.svg",
    liveUrl: "https://img.woodfish.site/admin/",
    githubUrl: "https://github.com/woodfishhhh/MuYuNest",
  },
  {
    slug: "jufe-offer",
    name: "江财OFFER",
    description:
      "由江西财经大学学生共同维护的资源导航，汇总实习校招、编程学习、竞赛活动与校内常用入口。",
    kind: "Community",
    avatarUrl: "/site-icons/jufe-offer.webp",
    liveUrl: "https://jufe.woodfish.site/",
    githubUrl: "https://github.com/woodfishhhh/jufe-offer",
  },
];

const workDetails: Record<string, WorkProjectDetail> = {
  filetomb: {
    subtitle: "formerly Obituary · obit / obitd",
    keywords: [
      "filetomb",
      "obituary",
      "obit",
      "obitd",
      "文件墓碑",
      "回收站",
      "保质期",
      "误删恢复",
      "agent",
      "windows",
    ],
    highlights: [
      "可逆删除与安全回收站：保留原路径与归档记录，误删文件或目录随时恢复",
      "文件保质期守卫：为调试脚本、日志与临时文件设定寿命，到期自动清理",
      "CLI 与桌面双栖能力：同时提供 obit / obitd 命令行与 Windows 桌面托盘及安装器",
      "服务普通用户与 AI Coding Agent：兼顾日常个人电脑防护与自动化工作区治理",
    ],
    stack: ["CLI (obit / obitd)", "Windows Tray", "Installer", "Safe Recycle"],
  },
  blog: {
    subtitle: "Immersive 3D Blog & Knowledge Base",
    keywords: ["woodfishnest", "muyunest", "blog", "three.js", "nuxt", "vue", "超立方体", "莫比乌斯带", "博客"],
    highlights: [
      "单页 3D 场景视角：超立方体与莫比乌斯带随昼夜主题无缝切换",
      "液态玻璃作品轨道：Orbit 与 Case 双模式平滑变形，支持拖拽交互",
      "构建期静态知识库：Shiki 高亮、MathJax 公式与亚毫秒本地检索",
    ],
    stack: ["Nuxt 5", "Vue 3.5", "Three.js", "Tailwind v4", "GSAP"],
  },
  "woodfish-theme": {
    subtitle: "Multi-Host Gradient Syntax & Effects Plugin Suite",
    keywords: [
      "woodfish-theme",
      "theme",
      "vscode",
      "cursor",
      "codex",
      "dsh",
      "jetbrains",
      "neovim",
      "oklch",
      "squircle",
      "渐变",
      "语法高亮",
      "特效插件",
      "主题",
    ],
    highlights: [
      "OKLCH 渐变语法高亮：内置手调预设与自动色彩推导算法，覆盖多款主流编辑器主题",
      "可插件化视觉特效：支持苹果平滑圆角（Squircle）、毛玻璃背景、彩虹光标与流式显影效果",
      "跨宿主统一体系：覆盖 VS Code / Cursor、Codex、dsh、JetBrains 与 Neovim 多端适配",
      "开放参数微调：所有视觉特效拆分为独立插件目录与 CSS 变量，保存后即时热重载",
    ],
    stack: ["VS Code / Cursor", "Codex / dsh", "JetBrains / Neovim", "OKLCH Gradients", "Effects Plugins"],
  },
  weather: {
    subtitle: "Minimalist Weather Workbench",
    keywords: ["weather", "weatherdemo", "天气", "工作台", "极简"],
    highlights: [
      "高对比黑白留白排版，将多维气象数据压缩进清晰阅读节奏",
      "轻量克制动效与响应式面板，适配桌面与移动端速查",
      "支持城市切换、趋势观察与低干扰信息层次",
    ],
    stack: ["Vue 3", "TypeScript", "Motion Design", "Weather API"],
  },
  pretext: {
    subtitle: "Spatial Typography & Cube Lab",
    keywords: ["pretext", "cube", "3d", "交互实验", "空间几何"],
    highlights: [
      "探索立体几何与文字排版的空间叙事结合",
      "可触摸拖拽的 3D 立方体交互实验场",
      "高帧率渲染与极简视觉语言",
    ],
    stack: ["Three.js", "WebGL", "Typography", "Interactive Lab"],
  },
  "image-bed": {
    subtitle: "Self-Hosted Media CDN & Upload Pipeline",
    keywords: ["image-bed", "图库", "图床", "木鱼图库", "typora", "cdn", "muyunest"],
    highlights: [
      "自托管 Hono + SQLite 媒体服务，稳定支撑博客全站图片分发",
      "配套可视化管理后台，一键浏览、筛选与外链管理",
      "提供 Typora 自定义上传 CLI，写作粘贴图片即自动入库",
    ],
    stack: ["Hono", "SQLite", "Vue 3", "Docker", "Upload CLI"],
  },
  "jufe-offer": {
    subtitle: "JUFE Student Resource Directory",
    keywords: ["jufe", "offer", "江财", "校招", "实习", "资源导航", "江西财经大学"],
    highlights: [
      "由江西财经大学学生共建共享的开源校园与求职导航",
      "覆盖实习校招、编程学习路线、学科竞赛与校内高频入口",
      "持续迭代维护，帮助同学更快定位优质信息与工具",
    ],
    stack: ["Community", "Open Source", "Static Web", "Career Guide"],
  },
};

const projects = normalizeContentPayload(workProjects);

export function getWorkProjects() {
  return projects;
}

export function getWorkDetail(slug: string): WorkProjectDetail | null {
  return workDetails[slug] ?? null;
}
