> **สถานะปัจจุบัน (2026-12-17):** API และ Dispatch staging deploy แล้วในบัญชี Cloudflare ที่ `cf` ใช้อยู่ โปรดใช้ resource map ด้านล่างเป็นค่าที่ตรวจพบล่าสุด ค่า secret และการเปิดรับ deploy ยังต้องตั้งแยกก่อนใช้งานเต็มรูปแบบ

# ai-sdk.pro · Cloudflare deployment platform

โมดูลนี้เป็น staging แบบแยกจากระบบ ai-sdk.pro เดิม API กับ Dashboard ใช้ `deploy-staging.ai-sdk.pro` ส่วนเว็บลูกค้าตั้งค่า `PROJECT_DOMAIN` ใน Wrangler ทั้งสองไฟล์ ใช้ `ai-sdk.pro` สำหรับทั้ง Dashboard และ subdomain ของโปรเจกต์ หน้าเว็บหลักเชื่อมผ่านเมนู Deploy ไปที่ `/deploy`

| ส่วน | งาน |
| --- | --- |
| API Worker | GitHub App OAuth, dashboard, project settings, env vars, signed webhook และ Queue |
| Workflow | อ่าน commit ผ่าน installation token, ตรวจ source, build, เก็บ log และ artifact ใน R2, เผยแพร่ User Worker |
| Dispatch Worker | ใช้ hostname จาก URL, อ่าน KV และตรวจ active deployment ใน D1 ก่อนส่งไป User Worker |
| D1 | ผู้ใช้, sessions, โปรเจกต์, คิวพร้อมประวัติ, custom domains และค่า env ที่เข้ารหัส |
| Cloudflare for SaaS | สร้าง custom hostname, แสดง DNS verification และเปิด route หลัง hostname กับ SSL เป็น active |

Worker ของลูกค้าหนึ่งตัวต่อ deployment ใช้ immutable script name เพื่อให้ build ที่เสร็จช้ากว่าเปลี่ยนเว็บกลับไป commit ก่อนหน้าไม่ได้ หาก KV ยังไม่อัปเดต จะเลือก Worker จาก active deployment ใน D1 เท่านั้น ชื่อ subdomain ที่ไม่มีโปรเจกต์ที่เผยแพร่แล้วจะได้ 404

## ขอบเขต staging

- Static HTML เผยแพร่ได้จาก root ที่มี `index.html` หรือ `public/` หากมี `public/index.html` สามารถตั้ง output folder เองได้ เผยแพร่เฉพาะนามสกุล asset ที่รองรับ ควรชี้ไปยังไดเรกทอรีสำหรับเผยแพร่โดยเฉพาะ เพราะไฟล์ที่อนุญาตในโฟลเดอร์นี้จะเป็นสาธารณะ
- Astro static และ Next.js static export ใช้ `npm ci --ignore-scripts` และ `npm run build` ใน Cloudflare Sandbox แยกต่อ deployment ต้องมี `package-lock.json` และค่า Next.js `output: "export"` สำหรับ Next.js เปิดด้วย `FRAMEWORK_BUILDS=enabled` หลังทดสอบ Container และ egress policy จริง
- Build container มีเวลาและขนาดจำกัด ออกได้เฉพาะ `registry.npmjs.org` และได้รับไฟล์ source กับค่าควบคุม build ที่กำหนดในโค้ด GitHub token, Cloudflare token และค่าตัวแปรของโปรเจกต์อยู่ใน Worker ฝั่งแพลตฟอร์ม
- Environment variables ถูกเข้ารหัสใน D1 และแนบเป็น secret bindings ตอน publish ตัวเสิร์ฟ static ไม่มีโค้ดลูกค้าที่อ่านค่าเหล่านี้ SSR, API routes, arbitrary User Worker code และ build-time secrets ยังไม่รองรับ
- Free มี 3 โปรเจกต์, 10 deploy ต่อ 24 ชั่วโมง และ 1 งานที่ค้างหรือกำลังทำ Pro มี 25 โปรเจกต์, 100 deploy และ 5 งานตามลำดับ เปลี่ยน plan ผ่าน operator ใน D1 ได้ ระบบชำระเงินยังไม่รวม เมื่อ webhook ชน quota จะตอบจำนวนงานที่จำกัดและไม่เริ่ม build เพิ่ม
- Dashboard เป็น invite-only ด้วย GitHub numeric IDs ตั้งค่า lifecycle ของ R2 แยกที่ `logs/` และ `artifacts/` รวมทั้งกำหนดขั้นตอน cleanup ของ User Worker รุ่นเก่า สัญญาณการละเมิด และ WAF rate limit ก่อนเปิดรับสาธารณะ การลบโปรเจกต์หยุด routing และลบค่าตัวแปรทันที ส่วน deployment log, artifacts และ Worker รุ่นเก่ายังเก็บไว้ให้ operator จัดการตาม retention policy

## Resource map และสถานะ staging ปัจจุบัน (2026-12-17)

| Resource | ชื่อ / ID | สถานะ |
| --- | --- | --- |
| API Worker | `aisdkpro-platform-api-staging` | Deploy แล้ว; version `43716919-21a7-4acb-8c9c-2a765a3d85e7`; `https://deploy-staging.ai-sdk.pro` ตอบ HTTP 200 |
| Dispatch Worker | `aisdkpro-platform-dispatch-staging` | Deploy แล้ว; version `9ededbc1-9b58-4ba2-8a92-0eb3236ad620` |
| Workers for Platforms namespace | `aisdkpro-platform-staging` / `d65b00c1-d770-4d7b-803c-f8317a65a406` | API ใช้ publish tenant Workers; Dispatch ผูก namespace นี้เป็น `TENANTS` |
| D1 | `aisdkpro-platform-staging` / `d7f37b95-ed03-4dd1-8756-aa1ae3fa5728` | Migration `0001` และ `0002` ใช้แล้ว |
| KV | `sdk_pro` / `b4859a4c6fa840159184497c35d35dee` | ผูก `ROUTES` ใน API และ Dispatch |
| R2 | `aisdkpro-platform-staging-builds` | สร้างและผูกกับ API เป็น `BUILD_DATA` |
| Queue | `aisdkpro-platform-staging-deploy` | Producer/consumer ผูกกับ API แล้ว |
| Workflow | `aisdkpro-platform-staging-deployment` | ผูกกับ API แล้ว |
| Build Container | `aisdkpro-platform-staging-build-sandbox` | ผูกเป็น `BuildSandbox`; จำกัดสูงสุด 2 instances |

การเชื่อม Artifact Git กับ Worker และการ deploy เป็นคนละสถานะกัน: source อยู่ใน `dispatchsource/main` แล้ว แต่ `cf builds workers get` ยังไม่พบ repository-backed Build configuration สำหรับ `dispatchsource` หรือ Worker staging ทั้งสองตัว การ deploy รอบนี้ทำด้วย `cf deploy` จาก checkout บน VPS โดยตรง ไม่ได้เกิดจาก Artifact Git build pipeline

### ก่อนเปิดใช้งาน deploy จริง

API ตอบหน้า dashboard ได้แล้ว แต่ค่าควบคุมการ deploy ยังปิดแบบ fail-closed: `PLATFORM_BRIDGE_ENABLED=false`, `PROJECT_ROUTING_READY=false`, `PUBLIC_DEPLOY_ENABLED=false`, `FRAMEWORK_BUILDS=disabled` ตั้ง secrets ต่อไปนี้กับ API Worker ด้วย `cf workers secrets update <SECRET_NAME> --worker aisdkpro-platform-api-staging --text <SECRET_VALUE>` ห้ามใส่ค่าจริงใน Git หรือ commit:

- `GITHUB_APP_PRIVATE_KEY`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_WEBHOOK_SECRET` (or the already-configured `GITHUB_DEPLOY_WEBHOOK_SECRET` for staging)
- `ENCRYPTION_KEY`
- `CLOUDFLARE_DEPLOY_TOKEN`
- `PLATFORM_BRIDGE_SECRET` (เมื่อเปิด first-party bridge)
- `SAAS_API_TOKEN` (เมื่อเปิด custom domain)

`BETA_GITHUB_IDS` ใน config จำกัดผู้ใช้ staging ไว้ที่ GitHub ID `312459747` ปัจจุบันอย่าเปิด `PROJECT_ROUTING_READY` หรือ `PUBLIC_DEPLOY_ENABLED` จนกว่าจะตั้ง secrets และยืนยัน flow build → publish → routing กับ deployment ทดสอบครบ

### Deploy ซ้ำจาก source checkout

```bash
cd infra/cloudflare-platform/runtime/api && cf deploy --provision=false
cd ../dispatch && cf deploy --provision=false
```

อย่ารันขั้นตอนสร้าง resource ซ้ำโดยไม่ตรวจชื่อก่อน และอย่าเอา secret หรือค่า token ลงไฟล์ config/commit

## เอกสารอ้างอิง

- [Workers for Platforms dynamic dispatch](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/dynamic-dispatch/)
- [User Worker static assets upload](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/static-assets/)
- [Cloudflare Sandbox security](https://developers.cloudflare.com/sandbox/concepts/security/)
- [Cloudflare for SaaS Worker fallback origin](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/worker-as-origin/)


## First-party integration (in development)

The Cloudflare Worker is the deployment control plane, not a second public
login/dashboard for the finished product. The user-facing entrypoint is
https://ai-sdk.pro/workspace/deploy, authenticated by the existing
Next.js Better Auth GitHub session. /deploy redirects to that page.

The Next.js BFF requires the same GitHub identity used for repository import,
then verifies the user's installation/repository access. It sends only a signed
HMAC control message to the existing Cloudflare Worker. The user's GitHub OAuth
token stays on the Next.js server and is NOT forwarded to the Worker.
Cloudflare resolves the existing users.github_id to existing D1 project records.

The signing secret PLATFORM_BRIDGE_SECRET must be independently generated
(minimum 32 bytes), installed in both Next.js server-only environment and
the Cloudflare API Worker. Never expose it as a NEXT_PUBLIC_ value, commit it,
log it, or reuse a GitHub or Better Auth encryption key.

Two independent gates default to false:
- PLATFORM_BRIDGE_ENABLED: allow authenticated first-party control-plane
  reads/imports after signing and origin are verified.
- PROJECT_ROUTING_READY: allow actual queue/deploy only after DNS/Workers
  routing and isolated build checks pass. Without it, deployment requests
  fail closed with HTTP 503; no fake URL or success status is returned.

The stage currently supports static HTML deployment. Astro/Next.js exports
require separate Sandbox/egress validation and FRAMEWORK_BUILDS=enabled.
Existing D1/KV/R2/Queue and Workers for Platforms bindings remain authoritative;
do not create a second registry or a second GitHub login. Do not enable
a wildcard route over the existing VPS.
