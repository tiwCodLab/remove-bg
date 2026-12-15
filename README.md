# ลบพื้นหลังรูป · รูปติดบัตร · รูปวีซ่า

เว็บลบพื้นหลังรูปและทำรูปติดบัตร/รูปวีซ่า AI ทำงานในเบราว์เซอร์ รูปไม่ถูกอัปโหลด

เว็บจริง: https://remove-bg-th.vercel.app

## รันในเครื่อง

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # ได้ไฟล์เว็บใน dist/
```

ต้องใช้ Node 18 ขึ้นไป

## โครงสร้าง

| ไฟล์ | หน้าที่ |
|---|---|
| `index.html`, `src/` | ตัวเครื่องมือ (Vite + JavaScript ล้วน) |
| `pages.config.js` | หน้า SEO แต่ละหน้า: ข้อความ, FAQ, ค่าเริ่มต้น (ขนาดรูป, สีพื้น) |
| `vite-seo-pages.js` | ปลั๊กอิน Vite ที่สร้างหน้า SEO, `sitemap.xml`, `robots.txt` |
| `src/paywall.js`, `server/` | ระบบขาย HD ผ่าน PromptPay (Omise) ปิดอยู่ เปิดด้วย `VITE_PAYWALL=on` ดู `.env.example` |

## Deploy (Vercel)

```bash
npx vercel@60 deploy --prod --yes
```

`SITE_URL` ตั้งไว้ใน `vercel.json`

## License

ใช้ [@imgly/background-removal](https://github.com/imgly/background-removal-js) ซึ่งเป็น AGPL-3.0
