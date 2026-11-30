import { readWorkspace } from "@/lib/people-workspace/store";
import { localSearch } from "@/lib/people-workspace/search";
export const dynamic="force-dynamic";
export async function GET(request:Request) {
 if(process.env.ACC_UNIFIED_SHELL!=="1")return new Response(null,{status:404});
 const query=new URL(request.url).searchParams.get("q")||"";
 return Response.json({people:readWorkspace(db=>localSearch(db,query))},{headers:{"Cache-Control":"no-store"}});
}
