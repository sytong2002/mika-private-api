require("dotenv").config();
const http=require("http");
const express=require("express");
const cors=require("cors");
const helmet=require("helmet");
const {Server}=require("socket.io");
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const jwt=require("jsonwebtoken");
const crypto=require("crypto");

const app=express(), server=http.createServer(app);
const io=new Server(server,{cors:{origin:process.env.CORS_ORIGIN||"*",methods:["GET","POST"]}});
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.NODE_ENV==="production"?{rejectUnauthorized:false}:false});
const q=(s,p=[])=>pool.query(s,p);
app.use(helmet()); app.use(cors({origin:process.env.CORS_ORIGIN||"*"})); app.use(express.json({limit:"8mb"}));
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const tokenFor=u=>jwt.sign({sub:u.id,role:u.role},process.env.JWT_SECRET,{expiresIn:"30d"});
function auth(req,res,next){try{const h=req.headers.authorization||"";const t=h.startsWith("Bearer ")?h.slice(7):"";req.claim=jwt.verify(t,process.env.JWT_SECRET);next();}catch(e){res.status(401).json({status:"fail","message":"Please log in"});}}
function admin(req,res,next){if(!["admin","super_admin"].includes(req.claim.role))return res.status(403).json({status:"fail",message:"Admin permission required"});next();}
const publicUser=u=>({_id:u.id,name:u.name,email:u.email,photo:u.photo||"",bio:u.bio||"",country:u.country||"",language:u.language||"",userType:u.user_type||"podcaster",role:u.role,followers:u.followers||0,following:u.following||0,createdAt:u.created_at,updatedAt:u.updated_at});
async function init(){
 await q(`CREATE TABLE IF NOT EXISTS users(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(80) NOT NULL, email varchar(254) UNIQUE NOT NULL,
 password_hash text NOT NULL, photo text DEFAULT '', bio text DEFAULT '', country text DEFAULT 'egypt',
 language text DEFAULT 'arabic', user_type text DEFAULT 'podcaster', role text NOT NULL DEFAULT 'user',
 is_blocked boolean NOT NULL DEFAULT false, followers integer NOT NULL DEFAULT 0, following integer NOT NULL DEFAULT 0,
 created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS rooms(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, description text DEFAULT '', owner_id uuid REFERENCES users(id) ON DELETE CASCADE, category text DEFAULT '', is_private boolean DEFAULT false, created_at timestamptz DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS categories(id serial PRIMARY KEY,name text NOT NULL UNIQUE)`);
 await q(`CREATE TABLE IF NOT EXISTS events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid REFERENCES users(id) ON DELETE CASCADE,title text NOT NULL,description text DEFAULT '',event_date timestamptz,created_at timestamptz DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS podcasts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid REFERENCES users(id) ON DELETE CASCADE,title text NOT NULL,description text DEFAULT '',audio_url text DEFAULT '',created_at timestamptz DEFAULT now())`);
 await q(`CREATE TABLE IF NOT EXISTS follows(follower_id uuid REFERENCES users(id) ON DELETE CASCADE,following_id uuid REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(follower_id,following_id))`);
 await q(`CREATE TABLE IF NOT EXISTS admin_logs(id bigserial PRIMARY KEY,admin_id uuid,action text NOT NULL,target_id text,details jsonb DEFAULT '{}',created_at timestamptz DEFAULT now())`);
 for(const n of ["Music","Talk","Education","Entertainment"]) await q("INSERT INTO categories(name) VALUES($1) ON CONFLICT DO NOTHING",[n]);
 const email=(process.env.SUPERADMIN_EMAIL||"").trim().toLowerCase(), pass=process.env.SUPERADMIN_PASSWORD||"";
 if(email&&pass.length>=14){
  const exists=await q("SELECT id FROM users WHERE email=$1",[email]);
  if(!exists.rowCount){const hash=await bcrypt.hash(pass,12);await q("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'super_admin')",["MIKA Owner",email,hash]);console.log("Initial Super Admin created from environment.");}
 }
}
app.get("/health",(req,res)=>res.json({ok:true,service:"mika-private-api",time:new Date().toISOString()}));
app.post("/api/v1/users/signup",asyncRoute(async(req,res)=>{
 const {name,email,password,passwordConfirm}=req.body||{};
 if(typeof name!=="string"||name.trim().length<3||typeof email!=="string"||email.trim().length<6||typeof password!=="string"||password.length<8||password!==passwordConfirm)return res.status(400).json({status:"fail",message:"Invalid name/email/password or password confirmation"});
 const em=email.trim().toLowerCase(); const exists=await q("SELECT id FROM users WHERE email=$1",[em]);if(exists.rowCount)return res.status(409).json({status:"fail",message:"Email already registered"});
 const hash=await bcrypt.hash(password,12);
 const r=await q("INSERT INTO users(name,email,password_hash,country,language,user_type) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[name.trim(),em,hash,req.body.country||"",req.body.language||"",req.body.userType||"podcaster"]);
 const u=r.rows[0];res.status(201).json({status:"success",token:tokenFor(u),data:{user:publicUser(u)}});
}));
app.post("/api/v1/users/login",asyncRoute(async(req,res)=>{
 const em=String(req.body.email||"").trim().toLowerCase(),r=await q("SELECT * FROM users WHERE email=$1",[em]);const u=r.rows[0];
 if(!u||u.is_blocked||!await bcrypt.compare(String(req.body.password||""),u.password_hash))return res.status(401).json({status:"fail",message:"Incorrect Email or Password"});
 res.json({status:"success",token:tokenFor(u),data:{user:publicUser(u)}});
}));
app.get("/api/v1/users/me",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM users WHERE id=$1",[req.claim.sub]);if(!r.rowCount)return res.status(404).json({status:"fail"});res.json({status:"success",data:{user:publicUser(r.rows[0])}});}));
app.patch("/api/v1/users/updateMe",auth,asyncRoute(async(req,res)=>{const {name,email,bio}=req.body;const r=await q("UPDATE users SET name=COALESCE($1,name),email=COALESCE($2,email),bio=COALESCE($3,bio),updated_at=now() WHERE id=$4 RETURNING *",[name||null,email?String(email).toLowerCase():null,bio??null,req.claim.sub]);res.json({status:"success",data:{user:publicUser(r.rows[0])}});}));
app.patch("/api/v1/users/updateMyPassword",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM users WHERE id=$1",[req.claim.sub]);const u=r.rows[0];const {passwordCurrent,password,passwordConfirm}=req.body;if(!await bcrypt.compare(passwordCurrent||"",u.password_hash)||!password||password.length<8||password!==passwordConfirm)return res.status(400).json({status:"fail",message:"Password validation failed"});await q("UPDATE users SET password_hash=$1,updated_at=now() WHERE id=$2",[await bcrypt.hash(password,12),u.id]);res.json({status:"success"});}));
app.post("/api/v1/users/forgotPassword",(req,res)=>res.status(501).json({status:"fail",message:"Email provider is not configured yet"}));
app.get("/api/v1/users/search",auth,asyncRoute(async(req,res)=>{const s=`%${String(req.query.s||"").slice(0,80)}%`;const r=await q("SELECT * FROM users WHERE name ILIKE $1 OR email ILIKE $1 ORDER BY created_at DESC LIMIT 30",[s]);res.json({status:"success",results:r.rows.map(publicUser)});}));
app.get("/api/v1/users/:id",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM users WHERE id=$1",[req.params.id]);if(!r.rowCount)return res.status(404).json({status:"fail"});res.json({status:"success",data:{user:publicUser(r.rows[0])}});}));
app.get("/api/v1/users/me/followers",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT u.* FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.following_id=$1",[req.claim.sub]);res.json({status:"success",results:r.rows.map(publicUser)});}));
app.get("/api/v1/users/me/following",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT u.* FROM follows f JOIN users u ON u.id=f.following_id WHERE f.follower_id=$1",[req.claim.sub]);res.json({status:"success",results:r.rows.map(publicUser)});}));
app.get("/api/v1/categories/",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT id,name FROM categories ORDER BY name");res.json({status:"success",results:r.rows});}));
app.get("/api/v1/rooms",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT r.*,u.name AS owner_name FROM rooms r LEFT JOIN users u ON u.id=r.owner_id ORDER BY r.created_at DESC LIMIT 100");res.json({status:"success",results:r.rows});}));
app.get("/api/v1/rooms/search",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM rooms WHERE name ILIKE $1 ORDER BY created_at DESC LIMIT 30",[`%${req.query.s||""}%`]);res.json({status:"success",results:r.rows});}));
app.get("/api/v1/rooms/:id",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM rooms WHERE id=$1",[req.params.id]);if(!r.rowCount)return res.status(404).json({status:"fail"});res.json({status:"success",data:r.rows[0]});}));
app.get("/api/v1/events/",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM events ORDER BY event_date NULLS LAST LIMIT 100");res.json({status:"success",results:r.rows});}));
app.get("/api/v1/events/me",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM events WHERE owner_id=$1 ORDER BY created_at DESC",[req.claim.sub]);res.json({status:"success",results:r.rows});}));
app.post("/api/v1/events/me",auth,asyncRoute(async(req,res)=>{if(!req.body.title)return res.status(400).json({status:"fail"});const r=await q("INSERT INTO events(owner_id,title,description,event_date) VALUES($1,$2,$3,$4) RETURNING *",[req.claim.sub,req.body.title,req.body.description||"",req.body.date||null]);res.status(201).json({status:"success",data:r.rows[0]});}));
app.get("/api/v1/podcasts",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT p.*,u.name AS creator_name FROM podcasts p JOIN users u ON u.id=p.owner_id ORDER BY p.created_at DESC LIMIT 100");res.json({status:"success",results:r.rows});}));
app.get("/api/v1/podcasts/me",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM podcasts WHERE owner_id=$1 ORDER BY created_at DESC",[req.claim.sub]);res.json({status:"success",results:r.rows});}));
app.get("/api/v1/podcasts/notMe",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM podcasts WHERE owner_id<>$1 ORDER BY created_at DESC LIMIT 100",[req.claim.sub]);res.json({status:"success",results:r.rows});}));
app.get("/api/v1/podcasts/following/me",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT p.* FROM podcasts p JOIN follows f ON f.following_id=p.owner_id WHERE f.follower_id=$1 ORDER BY p.created_at DESC",[req.claim.sub]);res.json({status:"success",results:r.rows});}));
app.get("/api/v1/podcasts/search",auth,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM podcasts WHERE title ILIKE $1 ORDER BY created_at DESC LIMIT 30",[`%${req.query.s||""}%`]);res.json({status:"success",results:r.rows});}));
app.post("/api/v1/podcasts",auth,(req,res)=>res.status(501).json({status:"fail",message:"Podcast media upload/signature storage is not configured"}));
app.post("/api/v1/podcasts/generateSignature",auth,(req,res)=>res.status(501).json({status:"fail",message:"Configure a private media storage provider before enabling uploads"}));
app.get("/api/admin/overview",auth,admin,asyncRoute(async(req,res)=>{const [u,r,p,e]=await Promise.all([q("SELECT count(*)::int n FROM users"),q("SELECT count(*)::int n FROM rooms"),q("SELECT count(*)::int n FROM podcasts"),q("SELECT count(*)::int n FROM events")]);res.json({users:u.rows[0].n,rooms:r.rows[0].n,podcasts:p.rows[0].n,events:e.rows[0].n});}));
app.get("/api/admin/users",auth,admin,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM users ORDER BY created_at DESC LIMIT 300");res.json({status:"success",results:r.rows.map(publicUser)});}));
app.patch("/api/admin/users/:id/block",auth,admin,asyncRoute(async(req,res)=>{const blocked=!!req.body.blocked;const r=await q("UPDATE users SET is_blocked=$1,updated_at=now() WHERE id=$2 RETURNING id,email,is_blocked",[blocked,req.params.id]);if(!r.rowCount)return res.status(404).json({status:"fail"});await q("INSERT INTO admin_logs(admin_id,action,target_id,details) VALUES($1,$2,$3,$4)",[req.claim.sub,blocked?"block_user":"unblock_user",req.params.id,JSON.stringify({})]);res.json({status:"success",user:r.rows[0]});}));
app.patch("/api/admin/users/:id/role",auth,admin,asyncRoute(async(req,res)=>{if(req.claim.role!=="super_admin")return res.status(403).json({status:"fail"});const role=["user","admin","super_admin"].includes(req.body.role)?req.body.role:null;if(!role)return res.status(400).json({status:"fail"});const r=await q("UPDATE users SET role=$1,updated_at=now() WHERE id=$2 RETURNING id,email,role",[role,req.params.id]);if(!r.rowCount)return res.status(404).json({status:"fail"});await q("INSERT INTO admin_logs(admin_id,action,target_id,details) VALUES($1,'change_role',$2,$3)",[req.claim.sub,req.params.id,JSON.stringify({role})]);res.json({status:"success",user:r.rows[0]});}));
app.get("/api/admin/logs",auth,admin,asyncRoute(async(req,res)=>{const r=await q("SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT 200");res.json({status:"success",results:r.rows});}));
io.use((socket,next)=>{try{const t=socket.handshake.auth?.token;if(!t)throw Error();socket.user=jwt.verify(t,process.env.JWT_SECRET);next();}catch(e){next(new Error("unauthorized"));}});
io.on("connection",socket=>{socket.on("msg",()=>socket.emit("fromServer",{ok:true}));socket.on("joinRoom",data=>{if(data?.roomId)socket.join(String(data.roomId));});socket.on("weHaveToGoBack",data=>{if(data?.roomId)socket.leave(String(data.roomId));});});
app.use((err,req,res,next)=>{console.error(err);res.status(err.status||500).json({status:"error",message:process.env.NODE_ENV==="production"?"Internal server error":err.message});});
const port=Number(process.env.PORT||8080);
init().then(()=>server.listen(port,()=>console.log(`MIKA API listening on ${port}`))).catch(e=>{console.error("Database initialization failed",e);process.exit(1);});
