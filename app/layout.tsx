import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finance AI Buddy",
  description:
    "AI-powered financial analysis assistant with document intelligence, RAG queries, and agentic workflows",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full antialiased">
      <body className="h-full flex flex-col bg-surface-dark text-white font-sans overflow-hidden">
        {children}
      </body>
    </html>
  );
}
