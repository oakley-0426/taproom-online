import {registerObservationActor} from './operations-observation-context';
import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {getDb} from '../scripts/mongo.mjs';
import {resolveUser} from './authorization';
// Cookies are shared across ports on the same host. Keep this trial's login
// independent from an existing local application, including logout/expiry.
const configuredCookieName=process.env.APP_SESSION_COOKIE_NAME;
if(configuredCookieName!==undefined&&!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(configuredCookieName))throw Error('APP_SESSION_COOKIE_NAME must be a nonempty cookie name of at most 64 letters, digits or underscores.');
export const cookieName=configuredCookieName??(process.env.USABILITY_PREVIEW_INSTANCE_ID?'taproom_usability_preview_session':'taproom_session');
export function passwordHash(password:string){const salt=randomBytes(16).toString('hex');return `${salt}:${scryptSync(password,salt,64).toString('hex')}`;}
export function verifyPassword(password:string,hash:string){try{const [salt,digest]=hash.split(':');const actual=scryptSync(password,salt,64),expected=Buffer.from(digest,'hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);}catch{return false;}}
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function sessionToken(r:Request){return r.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
export async function actor(r:Request){const token=sessionToken(r);if(!token)return null;const db=await getDb(),session=await db.collection('auth_sessions').findOne({_id:digest(token) as any,expiresAt:{$gt:new Date()}});if(!session)return null;const user=await db.collection('users').findOne({_id:session.userId,disabled:{$ne:true}});if(!user||user.realm==='supplier'||user.role==='supplier'||String(user.passwordHash||'').startsWith('supplier-scrypt-v1$')||(session.passwordVersion||0)!==(user.passwordVersion||0))return null;const resolved=await resolveUser(db,user);Object.defineProperty(resolved,'authSessionId',{value:digest(token),enumerable:false});registerObservationActor(resolved);return resolved;}
const DAY_SECONDS=24*60*60;
export async function createSession(userId:string,passwordVersion=0,maxAgeSeconds=12*60*60){const token=randomBytes(32).toString('hex');await (await getDb()).collection('auth_sessions').insertOne({_id:digest(token) as any,userId,passwordVersion,expiresAt:new Date(Date.now()+maxAgeSeconds*1000)});return token;}
export async function revoke(r:Request){const token=sessionToken(r);if(token)await (await getDb()).collection('auth_sessions').deleteOne({_id:digest(token) as any});}
export function sessionCookie(token:string,maxAge=DAY_SECONDS){return `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.APP_SECURE_COOKIES==='true'?'; Secure':''}`;}
export async function loginCookie(userId:string,passwordVersion:number,rememberMe:boolean){
 const lifetime=rememberMe?30*DAY_SECONDS:DAY_SECONDS;
 const token=await createSession(userId,passwordVersion,lifetime);
 return sessionCookie(token,lifetime);
}
export {sameOrigin} from './request-origin';
