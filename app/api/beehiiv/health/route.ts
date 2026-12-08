import { beehiivHealth } from "@/lib/beehiiv";

export async function GET() {
  const health = await beehiivHealth(process.env, fetch);
  return Response.json(health);
}
