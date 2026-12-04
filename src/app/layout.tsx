import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "botbot", description: "Bot 对话、频道协作与网页预览" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
