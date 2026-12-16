# 05 กล้อง UI Overlay และการเซฟ

## 1. ท่าสัมผัส
| ท่า | ผล |
|---|---|
| แตะ (ขยับ < 10 dp, < 0.3 วิ) | เลือก/วาง |
| ลาก 1 นิ้ว (โหมดดู) | Pan |
| ลาก 1 นิ้ว (โหมดสร้าง) | วาดถนน/โซน |
| 2 นิ้ว ถ่างหุบ | Zoom |
| 2 นิ้ว บิด (เกิน 8°) | หมุน |

มีนิ้วที่สองลงมาให้ยกเลิก preview การสร้างทันที และนิ้วที่เริ่มบน UI ต้องไม่ส่งถึงแผนที่

## 2. กล้อง
```csharp
// Pan: ให้จุดบนพื้นติดนิ้ว
if (ground.Raycast(cam.ScreenPointToRay(prev), out var a) &&
    ground.Raycast(cam.ScreenPointToRay(now),  out var b))
    pivot += cam.ScreenPointToRay(prev).GetPoint(a)
           - cam.ScreenPointToRay(now).GetPoint(b);

// Zoom และมุมก้ม (z: 0 ใกล้, 1 ไกล)
float pitch = Mathf.Lerp(25f, 60f, pitchCurve.Evaluate(z));
float dist  = Mathf.Lerp(minDist, maxDist, z * z);

// Inertia ไม่ขึ้นกับเฟรมเรต
velocity *= Mathf.Exp(-damping * Time.unscaledDeltaTime);
```
Pan ต้องจำกัดขอบแผนที่ การซูมและหมุนใช้จุดกึ่งกลางสองนิ้วเป็นศูนย์กลาง

## 3. UI
- แถบบน: เงิน ประชากร ความสุข และแถบ RCI
- แถบล่าง: ถนน โซน ไฟ น้ำ บริการ ทุบ
- ปุ่มอย่างน้อย 48 dp อยู่ใน safe area
- ก่อนสร้างแสดงราคา และมี Undo

## 4. Data Overlay
Global Property ใช้บอก **โหมด** ได้ แต่สถานะรายตึกต้องมีข้อมูลเพิ่ม แนะนำ data texture 128×128 (1 texel = 1 ช่อง)

- R = ไฟหรือน้ำ (เขียนตามโหมดที่เปิด), G = มลพิษ, B = จราจร, A = อาชญากรรม

```hlsl
float4 d = SAMPLE_TEXTURE2D(_CityData, sampler_point_clamp, worldPos.xz / _MapSize);
if (_OverlayMode == 1) {                 // ไฟฟ้า
    float gray = dot(col.rgb, float3(0.3, 0.59, 0.11));
    col.rgb = hasBuilding
        ? (d.r > 0.5 ? float3(0.2, 0.7, 1) : float3(1, 0.25, 0.2))
        : lerp(gray, 1, 0.6);
}
```
ตึกที่ไม่เกี่ยวข้องใช้สีเทาอ่อนแบบทึบ แทนโปร่งแสง เพื่อเลี่ยง overdraw และปัญหาเรียงลำดับ อัปเดต texture เฉพาะเมื่อข้อมูลเปลี่ยน

## 5. Save/Load
### รูปแบบไฟล์ (Binary + GZip)
```
Header : magic "CITY" | version u16 | width u16 | height u16 | checksum u32
Body   : [GZip] เงิน, เวลา, ภาษี, RNG seed
         cells[]  (terrain, zone, road/line flags, fire, buildingId)
         buildings[]
```
ไม่ต้องเซฟ power, water, coverage เพราะคำนวณใหม่ได้ ค่าที่สะสมตามเวลา (เช่น landValue ถ้าออกแบบให้ค่อยๆ เปลี่ยน) ต้องเซฟ

เอกสารเดิมประเมิน 50–150 KB ด้วยโครงสร้างนี้น่าจะไม่เกินนั้น แต่ควรวัดจากเมืองเต็มจริง

### เซฟอย่างปลอดภัย
1. Main thread คัดลอก snapshot
2. Background thread serialize และบีบอัด
3. เขียน `city.tmp` แล้ว replace เป็น `city.sav` เก็บ `city.bak` ไว้หนึ่งชุด
4. Auto-save ทุก 60 วินาที และเมื่อแอปถูกพัก (`OnApplicationPause`)

โหลด: ตรวจ magic, checksum, version → migrate → คำนวณโครงข่ายใหม่ ถ้าเสียให้เปิด `.bak`

## กรณีทดสอบ
- เซฟ โหลด แล้วสถิติเมืองต้องตรงกัน
- ปิดแอประหว่างเซฟ ไฟล์เดิมต้องไม่เสีย
- ทดสอบจอหลายอัตราส่วนและจอติ่ง
