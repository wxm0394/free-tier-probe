// Minimal VLESS+WS server: downloads xray-core on first start, config from env.
// Env: UUID (required), WS_PATH (default /ws), PORT (platform-provided).
const http=require("http"),fs=require("fs"),path=require("path"),{spawn,execSync}=require("child_process");
const PORT=parseInt(process.env.PORT||"3000",10);
const UUID=process.env.UUID, WS_PATH=process.env.WS_PATH||"/ws";
if(!UUID){console.error("UUID env required");process.exit(1);}
const dir=path.join(__dirname,".xray"),bin=path.join(dir,"xray");
function ensure(){
  if(fs.existsSync(bin))return;
  fs.mkdirSync(dir,{recursive:true});
  const url="https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip";
  execSync(`curl -fsSL -o ${dir}/x.zip ${url} && cd ${dir} && unzip -o -q x.zip xray && chmod +x xray`,{stdio:"inherit"});
}
ensure();
const cfg={log:{loglevel:"warning"},inbounds:[{listen:"127.0.0.1",port:PORT+1,protocol:"vless",
 settings:{clients:[{id:UUID}],decryption:"none"},
 streamSettings:{network:"ws",wsSettings:{path:WS_PATH}}}],
 outbounds:[{protocol:"freedom"}]};
fs.writeFileSync(path.join(dir,"config.json"),JSON.stringify(cfg));
const xr=spawn(bin,["run","-config",path.join(dir,"config.json")],{stdio:"inherit"});
xr.on("exit",c=>{console.error("xray exited",c);process.exit(c||1);});
// Front server: health on /, proxy WS upgrade + plain HTTP to xray.
const srv=http.createServer((req,res)=>{
  if(req.url==="/health"||req.url==="/"){res.writeHead(200,{"content-type":"text/plain"});res.end("ok\n");return;}
  res.writeHead(404);res.end();
});
srv.on("upgrade",(req,socket,head)=>{
  const net=require("net");
  const up=net.connect(PORT+1,"127.0.0.1",()=>{
    let raw=`${req.method} ${req.url} HTTP/1.1\r\n`;
    for(let i=0;i<req.rawHeaders.length;i+=2)raw+=`${req.rawHeaders[i]}: ${req.rawHeaders[i+1]}\r\n`;
    raw+="\r\n";up.write(raw);if(head&&head.length)up.write(head);
    up.pipe(socket);socket.pipe(up);
  });
  up.on("error",()=>socket.destroy());socket.on("error",()=>up.destroy());
});
srv.listen(PORT,"0.0.0.0",()=>console.log("listening",PORT,"ws path",WS_PATH));
