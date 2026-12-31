export async function GET() {
  return Response.json({
    mode: 'p2p',
    ready: true,
    note: 'Vercel-native WebRTC P2P rooms active (optional NEXT_PUBLIC_WS_URL supported for dedicated WS server).',
  });
}
