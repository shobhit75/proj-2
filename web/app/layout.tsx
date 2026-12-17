import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "StreamSphere — Watch what moves you",
  description: "A streaming platform demonstration with catalogue discovery, playback entitlements and subscriptions.",
  applicationName: "StreamSphere"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
