import './globals.css';

export const metadata = {
  title: 'Game Hub — Play Browser Games Online',
  description: 'A single arcade hub hosting Paper.io 2 Online and upcoming multiplayer and mini-games.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
