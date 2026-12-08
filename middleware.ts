import { NextResponse, type NextRequest } from "next/server";
export function middleware(request: NextRequest) {
 const headers=new Headers(request.headers);
 headers.delete("x-acc-people-readonly");
 if(process.env.ACC_UNIFIED_SHELL==="1" && (request.nextUrl.pathname==="/people" || request.nextUrl.pathname.startsWith("/people/") || request.nextUrl.pathname==="/api/local-search")) headers.set("x-acc-people-readonly","1");
 return NextResponse.next({request:{headers}});
}
export const config={matcher:["/((?!_next|favicon.ico).*)"]};
