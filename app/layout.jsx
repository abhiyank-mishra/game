import './globals.css';

export const metadata = {
  title: 'Paper.io 2 Online — Play With Friends',
  description: 'Real-time Next.js multiplayer Paper.io 2 game with private room codes, random island shapes, and smart fill bots.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
