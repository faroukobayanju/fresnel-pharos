import { handleGetInspect } from '@/lib/handlers';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return handleGetInspect(request);
}
