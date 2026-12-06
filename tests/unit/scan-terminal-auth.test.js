/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
jest.mock('../../db',()=>({query:jest.fn()}));
const db=require('../../db');
const jwt=require('jsonwebtoken');
const {randomUUID}=require('crypto');
const {sessionClaimsVerdict}=require('../../utils/auth-token-policy');
const terminal=require('../../middleware/scan-terminal-auth');
const base={id:randomUUID(),role:'agent_relais',relais_id:randomUUID(),account_activation_required:false};
const parent=()=>({scoped:false,jti:randomUUID(),authTime:Math.floor(Date.now()/1000)-10,exp:Math.floor(Date.now()/1000)+600});
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis(),end:jest.fn()});
const initialWrites=process.env.SCAN_TERMINAL_WRITES;
beforeEach(()=>{delete process.env.SCAN_TERMINAL_WRITES;process.env.JWT_SECRET='scanner-unit-test-secret-at-least-32-characters';db.query.mockReset();});
afterAll(()=>{if(initialWrites===undefined)delete process.env.SCAN_TERMINAL_WRITES;else process.env.SCAN_TERMINAL_WRITES=initialWrites;});
test('jeton distinct, ne devient jamais session et ne dépasse pas le parent',()=>{
 const p=parent(),out=terminal.mintTerminal(base,p),claims=jwt.verify(out.token,process.env.JWT_SECRET,{algorithms:['HS256'],audience:'komerce-scan-terminal',issuer:'komerce'});
 expect(terminal.validClaims(claims)).toBe(true);
 expect(sessionClaimsVerdict(claims).ok).toBe(false);
 expect(claims.parent_jti).toBe(p.jti);
 expect(claims.exp).toBe(p.exp);
 expect(terminal.mintTerminal({...base,role:'client'},p)).toBeNull();
 expect(terminal.mintTerminal({...base,relais_id:null},p)).toBeNull();
 expect(terminal.mintTerminal(base,{...p,scoped:true})).toBeNull();
});
test('authentifie le terminal sur identité actuelle, pas sur cookie ni claims seuls',async()=>{
 const p=parent(),{token}=terminal.mintTerminal(base,p);
 db.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[base]});
 const req={headers:{authorization:'Bearer '+token}},r=res(),next=jest.fn();
 await terminal.authenticateTerminal(req,r,next);
 expect(next).toHaveBeenCalledWith();expect(req.scanTerminal.actor).toEqual(base);expect(req.auth).toBeUndefined();expect(req.user).toBeUndefined();
 expect(db.query.mock.calls[0][1][1]).toBe(p.jti);
});
test.each(['revoked','relay','role','activation','credentials'])('refus après changement %s',async kind=>{
 const {token}=terminal.mintTerminal(base,parent()),req={headers:{authorization:'Bearer '+token}},r=res(),next=jest.fn();
 db.query.mockResolvedValueOnce({rows:kind==='revoked'?[{}]:[]});
 const user={...base,...({relay:{relais_id:randomUUID()},role:{role:'agent_hub'},activation:{account_activation_required:true},credentials:{credentials_changed_at:new Date()}}[kind]||{})};
 if(kind!=='revoked')db.query.mockResolvedValueOnce({rows:[user]});
 await terminal.authenticateTerminal(req,r,next);
 expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(kind==='revoked'?401:403);
});
test('session canonique et cookie seuls refusés',async()=>{
 const token=jwt.sign({id:base.id,jti:randomUUID(),token_use:'session',auth_time:Math.floor(Date.now()/1000),amr:['password']},process.env.JWT_SECRET,{expiresIn:600});
 for(const req of [{headers:{authorization:'Bearer '+token}},{headers:{},cookies:{kmrc_jwt:token}}]){
   const r=res(),next=jest.fn();await terminal.authenticateTerminal(req,r,next);expect(r.status).toHaveBeenCalledWith(401);expect(next).not.toHaveBeenCalled();
 }
 expect(db.query).not.toHaveBeenCalled();
});
test('déconnexion révoque le jti exact',async()=>{
 const jti=randomUUID(),expires=Math.floor(Date.now()/1000)+600,r=res(),next=jest.fn();db.query.mockResolvedValue({});
 await terminal.revokeTerminal({scanTerminal:{jti,expires}},r,next);
 expect(db.query.mock.calls[0][1]).toEqual([jti,expires]);expect(r.status).toHaveBeenCalledWith(204);
});

test('le vrai middleware back-office rejette le jeton scanner avant toute lecture DB',async()=>{
 const {token}=terminal.mintTerminal(base,parent()),req={headers:{authorization:'Bearer '+token},cookies:{}},r=res(),next=jest.fn();
 const {authenticate}=require('../../middleware/auth');
 await authenticate(req,r,next);
 expect(r.status).toHaveBeenCalledWith(401);
 expect(next).not.toHaveBeenCalled();
 expect(db.query).not.toHaveBeenCalled();
});

test('un jeton essai ne devient pas opérationnel quand le flag change ; révocation globale immédiate des writes',async()=>{
 const p=parent(),readOnly=terminal.mintTerminal(base,p);expect(readOnly.mode).toBe('read_only');
 process.env.SCAN_TERMINAL_WRITES='1';
 const operational=terminal.mintTerminal(base,p);expect(operational.mode).toBe('operational');
 async function readMode(token){db.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[base]});const req={headers:{authorization:'Bearer '+token}},r=res(),next=jest.fn();await terminal.authenticateTerminal(req,r,next);expect(next).toHaveBeenCalled();return req.scanTerminal.mode;}
 expect(await readMode(readOnly.token)).toBe('read_only');
 expect(await readMode(operational.token)).toBe('operational');
 delete process.env.SCAN_TERMINAL_WRITES;
 expect(await readMode(operational.token)).toBe('read_only');
});

test('admin : inspection seule même lorsque les writers sont activés, refus du changement de rôle',async()=>{
 process.env.SCAN_TERMINAL_WRITES='1';
 const admin={...base,role:'admin',relais_id:null},out=terminal.mintTerminal(admin,parent());
 const claims=jwt.verify(out.token,process.env.JWT_SECRET,{algorithms:['HS256'],audience:'komerce-scan-terminal',issuer:'komerce'});
 expect(out.mode).toBe('read_only');expect(terminal.validClaims(claims)).toBe(true);
 expect(terminal.validClaims({...claims,mode:'operational'})).toBe(false);
 expect(sessionClaimsVerdict(claims).ok).toBe(false);
 const req={headers:{authorization:'Bearer '+out.token}},r=res(),next=jest.fn();
 db.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[admin]});
 await terminal.authenticateTerminal(req,r,next);
 expect(next).toHaveBeenCalledWith();expect(req.scanTerminal.mode).toBe('read_only');
 db.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{...admin,role:'agent_hub'}]});
 const rejected=res(),denied=jest.fn();
 await terminal.authenticateTerminal({headers:req.headers},rejected,denied);
 expect(rejected.status).toHaveBeenCalledWith(403);expect(denied).not.toHaveBeenCalled();
});
