# Deploy backend ใหม่ (ยังไม่เปิดใช้งาน build)

ตัวนี้คือครึ่งที่ repo หลักไม่มีครับ ทำงานบน VPS แยกจาก Worker ครับ

## สายไฟทั้งหมด

1. ผู้ใช้กด deploy ในเว็บ
2. Worker เซ็นคำสั่งด้วย `PLATFORM_BRIDGE_SECRET` แล้วส่งมาที่ `POST /internal/workspace` ของตัวนี้ครับ
3. ตัวนี้ตรวจลายเซ็น แล้วจัดการโปรเจกต์ใน Neon ครับ (รายการโปรเจกต์, สร้างโปรเจกต์, ประวัติงาน, สั่ง deploy)
4. คำสั่ง deploy จะกลายเป็นแถวในตาราง `aisdk_pro.deployment_intake` สถานะ `pending` ครับ (ตารางนี้คือคิวงานครับ ไม่ได้ใช้ Cloudflare Queue ครับ)
5. GitHub webhook จาก GitHub App ก็ลงตารางเดียวกันนี้ครับ ผ่าน Worker ครับ
6. ตัวอ่านคิวในไฟล์นี้จะหยิบงานที่ค้างอยู่ไปทำครับ ขั้นตอน build จริงยังไม่เขียนครับ เปิดสวิตช์ไม่ได้จนกว่าจะเขียนเสร็จครับ

## ค่าต้องเตรียมก่อนติดตั้งบนเครื่อง

- `DATABASE_URL`: สายเชื่อม Neon แบบตรงของเครื่องนี้ (ตัวเดียวกับที่ Hyperdrive ชี้ไป ต้องเป็นโปรเจกต์เดียวกัน)
- `PLATFORM_BRIDGE_SECRET`: ค่ายาวอย่างน้อย 32 ตัว ค่านี้ต้องตรงกันทั้งสองฝั่ง คือในไฟล์ env ของเครื่องนี้ และใน Secret ของ Worker ชื่อ `PLATFORM_BRIDGE_SECRET` ครับ
- `GITHUB_APP_ID`: เลข ID ของ GitHub App ตัวใหม่
- ไฟล์ Private key ของ GitHub App วางไว้ที่ `/opt/deploy-backend/github-app.pem` ครับ ห้ามส่งไฟล์นี้ในแชทครับ
- `ENABLE_DISPATCHER`: ตั้งเป็น `false` ไว้ก่อนครับ เปิดได้เมื่อขั้น build เสร็จเท่านั้นครับ

## ชื่อ DNS ที่ต้องสร้างใน Cloudflare

- `deploy.ai-sdk.pro` ชี้มาที่เครื่องนี้ครับ เปิด proxy ส้มไว้ครับ ใช้รับคำสั่งจาก Worker ครับ
- `*.preview.ai-sdk.pro` ชี้มาที่เครื่องนี้ครับ เปิด proxy ส้มไว้ครับ ใช้โชว์เว็บของลูกค้าหลัง deploy ครับ (สร้างทีหลังตอนขั้น build เสร็จก็ได้ครับ)

## ขั้นติดตั้งบนเครื่อง (ทำทีหลัง info ครบ)

1. คัดลอกโฟลเดอร์นี้ไปไว้ที่ `/opt/deploy-backend`
2. สร้างไฟล์ `.env` ใส่ค่าข้างบนครับ ตั้งสิทธิ์อ่านได้อย่างเดียวครับ
3. รัน `npm install`
4. สร้าง service ใน systemd ชื่อ `deploy-backend` ให้ชี้มาที่ไฟล์นี้ครับ
5. เพิ่ม server block ใน nginx สำหรับ `deploy.ai-sdk.pro` ส่งต่อไปพอร์ตของตัวนี้ครับ
6. ตั้งค่า `PLATFORM_DEPLOY_ORIGIN` ใน Worker ให้เป็น `https://deploy.ai-sdk.pro` ครับ
