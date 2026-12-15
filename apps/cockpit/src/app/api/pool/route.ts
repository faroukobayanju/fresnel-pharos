import { handleGetPool } from '@/lib/handlers';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return handleGetPool();
}
