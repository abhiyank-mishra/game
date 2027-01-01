import { redirect } from 'next/navigation';
import GameHub from '@/components/GameHub';

export default async function HomePage({ searchParams }) {
  const params = await searchParams;
  const room = typeof params?.room === 'string' ? params.room.trim() : '';
  if (room) {
    redirect(`/paper-io?room=${encodeURIComponent(room)}`);
  }
  return <GameHub />;
}
