import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const owner = "00000000-0000-4000-8000-000000000001";
const id = "00000000-0000-4000-8000-000000000002";
const account = "00000000-0000-4000-8000-000000000003";
const {rpc, getUser} = vi.hoisted(()=>({rpc:vi.fn(),getUser:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({supabaseServer:async()=>({rpc,auth:{getUser}})}));
const input={actor_id:owner,id,account_id:account,amount:6,date:"2026-12-09"};
const submit=(body:unknown)=>POST(new Request("http://localhost/api/transactions/review-pending",{method:"POST",body:JSON.stringify(body)}));

describe("review an offline Wallet purchase",()=>{
  it("uses only the dedicated receipt lookup and keeps it user-private",async()=>{
    getUser.mockResolvedValue({data:{user:{id:owner}}});
    rpc.mockReset().mockResolvedValue({data:{code:"ready"},error:null});
    const res=await submit(input);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(await res.json()).toEqual({code:"ready"});
    expect(rpc).toHaveBeenCalledExactlyOnceWith("wallet_review_form_entry",{p_id:id,p_entry:input,p_timezone:"UTC"});
  });
  it("preserves unidentified purchases and refuses an alternate viewer",async()=>{
    getUser.mockResolvedValue({data:{user:{id:owner}}});rpc.mockClear();
    expect((await submit({...input,id:undefined})).status).toBe(400);
    expect((await submit({...input,actor_id:account})).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("fails closed when the read command is unavailable",async()=>{
    getUser.mockResolvedValue({data:{user:{id:owner}}});
    rpc.mockReset().mockResolvedValue({data:null,error:{code:"PGRST202"}});
    expect((await submit(input)).status).toBe(503);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
