import { handlePostPreflight } from '@/lib/handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return handlePostPreflight(request);
}
