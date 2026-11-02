# READ ONLY. Cloudflare zone rules that could override cache headers. Prints rule expressions and actions only.
import json,pathlib,re,subprocess,urllib.request,urllib.error
subprocess.run("npx wrangler whoami",shell=True,capture_output=True,text=True,timeout=90)
tok=re.search(r'oauth_token\s*=\s*"([^"]+)"',(pathlib.Path.home()/"Library/Preferences/.wrangler/config/default.toml").read_text()).group(1)
def api(p):
    r=urllib.request.Request("https://api.cloudflare.com/client/v4"+p,headers={"Authorization":"Bearer "+tok,"User-Agent":"Mozilla/5.0"})
    try: return json.load(urllib.request.urlopen(r,timeout=30))
    except urllib.error.HTTPError as e: return {"success":False,"status":e.code,"errors":json.loads(e.read() or b"{}").get("errors")}
z=api("/zones?name=financepsuguide.com"); print("zones ok",z.get("success"),z.get("status",""),str(z.get("errors",""))[:120])
if not z.get("result"): raise SystemExit
i=z["result"][0]["id"]
for name,p in [("cache rules",f"/zones/{i}/rulesets/phases/http_request_cache_settings/entrypoint"),("page rules",f"/zones/{i}/pagerules"),("browser cache ttl",f"/zones/{i}/settings/browser_cache_ttl"),("cache level",f"/zones/{i}/settings/cache_level")]:
    d=api(p); res=d.get("result"); print(name,"ok" if d.get("success") else f"NOT READABLE {d.get('status')} {str(d.get('errors'))[:100]}", json.dumps(res.get("rules",res.get("value")) if isinstance(res,dict) else res)[:500] if res is not None else "")
