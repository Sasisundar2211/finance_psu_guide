# READ ONLY. Pages Functions requests on the account today (UTC), against the shared Free quota of 100,000/day. No secret is printed.
import json,pathlib,re,subprocess,urllib.request,datetime
who=subprocess.run("npx wrangler whoami",shell=True,capture_output=True,text=True,timeout=90).stdout
acc=re.search(r"\b[0-9a-f]{32}\b",who).group(0)
tok=re.search(r'oauth_token\s*=\s*"([^"]+)"',(pathlib.Path.home()/"Library/Preferences/.wrangler/config/default.toml").read_text()).group(1)
now=datetime.datetime.now(datetime.timezone.utc); start=now.replace(hour=0,minute=0,second=0,microsecond=0)
q={"query":"query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){pagesFunctionsInvocationsAdaptiveGroups(limit:50,filter:{datetime_geq:$s,datetime_leq:$e}){sum{requests errors}}}}}","variables":{"a":acc,"s":start.isoformat().replace('+00:00','Z'),"e":now.isoformat().replace('+00:00','Z')}}
r=urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",data=json.dumps(q).encode(),headers={"Authorization":"Bearer "+tok,"Content-Type":"application/json","User-Agent":"Mozilla/5.0"})
d=json.load(urllib.request.urlopen(r,timeout=30)); print(now.isoformat()[:16],d["data"]["viewer"]["accounts"][0]["pagesFunctionsInvocationsAdaptiveGroups"])
