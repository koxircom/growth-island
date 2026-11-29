import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./theme-minecraft.css";
import { ThemeProvider } from "./theme-provider";

export const metadata: Metadata = {
  title: "成长小岛 · 每一小步，都闪闪发光",
  description: "属于每个孩子的成长空间。轻松打卡，专注一小步，一起发现成长。",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "成长小岛" },
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f5f9f6",
};
const PREPAINT_THEME_SCRIPT = `(function(){try{var v=localStorage.getItem('growth-island-theme-v1');document.documentElement.dataset.theme=v==='minecraft'?'minecraft':'island';}catch(e){document.documentElement.dataset.theme='island';}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT_THEME_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
