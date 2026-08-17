# Hướng dẫn lên sóng — dành cho người mới

Kiểm và cập nhật ngày 2026-08-17.

## Trước tiên: bạn có được LIVE không?

**TikTok yêu cầu 1.000 followers mới dùng được LIVE.** Không có ngoại lệ với tài
khoản thường, áp dụng cho cả điện thoại lẫn PC. Dưới ngưỡng đó thì **không có
nút Go Live và không có stream key** — không làm được gì trong trang này cả.

Kiểm ngay: mở TikTok, bấm **+**. Nếu không thấy **LIVE** bên cạnh Camera và
Upload thì tài khoản chưa đủ điều kiện.

Live từ PC còn cần tài khoản không bị hạn chế và một **stream key**, TikTok cấp ở
màn hình Go Live.

## Cần có sẵn

| | |
|---|---|
| TikTok **1.000+ followers** | Bắt buộc |
| **OBS Studio** 30 trở lên | <https://obsproject.com/download> — miễn phí |
| **VLC — bản 64-bit** | Chỉ để phát cả thư mục nhạc. **Phải đúng 64-bit**, xem cảnh báo dưới |
| **Node.js 20+** | Để chạy server này |
| Nhạc trong `C:\stream-music\` | Xem `docs/music-starter.md` |

> ⚠️ **VLC phải là bản 64-bit, không phải 32-bit.**
>
> OBS là chương trình 64-bit, nên nó chỉ nạp được thư viện VLC 64-bit. Cài nhầm
> bản 32-bit thì source `Nhac` **hiện màu đỏ trong khung Sources và không có
> kênh nào trong Audio Mixer** — nhạc im lặng hoàn toàn.
>
> Dấu hiệu nhận biết: VLC nằm ở `C:\Program Files (x86)\VideoLAN\` là **bản
> 32-bit, sai**. Đúng thì phải ở `C:\Program Files\VideoLAN\`.
>
> Nút tải mặc định ở videolan.org đôi khi vẫn đưa bản 32-bit. Phải bấm mũi tên
> cạnh nút tải và chọn đúng **Windows 64bit**. Cài đè lên bản cũ được, không cần
> gỡ. Cài xong **khởi động lại OBS**.
>
> Gặp thật ngày 2026-08-17 và mất một lúc mới tìm ra, vì OBS không nói lý do —
> nó chỉ tô đỏ cái tên.

---

## Bước 1 — Chạy server

```bash
cd tiktok-live-games
npm install        # chỉ lần đầu
npm start
```

**Để cửa sổ đó mở suốt buổi live.** Đóng nó là overlay chết.

Kiểm tra: mở <http://localhost:3000> trong trình duyệt, phải thấy dashboard.

## Bước 2 — Tên TikTok trong OBS ✅ đã điền sẵn

Cấu hình OBS đã ghi sẵn **và đã điền tên `family_shop_vn`**. Bước này không còn
việc gì phải làm — URL hiện tại của source `Be ca` là:

```
http://localhost:3000/games/aquarium/index.html?id=family_shop_vn&layout=portrait&bpm=128
```

Chỉ cần sửa lại nếu bạn **đổi TikTok ID**. Khi đó: bấm đúp vào **`Be ca`** trong
khung **Sources**, sửa đoạn sau `id=` thành ID mới — **phần sau dấu `@`, không gõ
dấu `@`** — rồi bấm **OK**.

> Đã kiểm ngày 2026-08-17: mở đúng URL này khi chưa live thì báo *"The requested
> user isn't online"*, nghĩa là TikTok **tìm thấy** tài khoản, chỉ là chưa phát.
> Nếu gõ sai tên thì lỗi khác hẳn: *"Failed to retrieve Room ID"*. Nhớ cách phân
> biệt này — nó cho biết ngay là sai tên hay chưa bật live.

### Ý nghĩa từng tham số

| | |
|---|---|
| `id=` | Phòng live cần kết nối — tên TikTok của bạn |
| `layout=portrait` | Khung dọc 1080×1920, đúng hình dạng điện thoại |
| `safe=1` | *(không dùng nữa)* Ẩn toàn bộ chữ bình luận. Bộ lọc đã kiểm trên **5.487 comment thật từ 13 phòng** — nên bình luận hiện bình thường. Thêm lại nếu gặp phòng bất thường |
| `bpm=128` | Cá nhún theo nhịp nhạc. 128 hợp với playlist bounce/house |

### Vì sao phải tự điền tên

Server này **không biết bạn là ai**. Không có đăng nhập TikTok, không có mật
khẩu, không có token — ở đâu trong dự án cũng không có.

Nó kết nối vào một phòng live **công khai**, đúng cách trình duyệt của một người
xem bất kỳ làm. Mà TikTok có hàng triệu phòng đang live, nên phải có ai đó nói
cho nó biết **phòng nào**. `id=` chính là chỗ đó.

Đây cũng là lý do một server chạy được cho nhiều streamer cùng lúc: **tên
TikTok chính là mã phòng**, và dữ liệu phòng này không bao giờ lọt sang phòng
khác.

### 💡 Và vì thế bạn kiểm tra được NGAY, không cần chờ tới lượt mình live

Vì `id=` nhận **bất kỳ tên nào**, bạn có thể trỏ nó vào một streamer khác
**đang live** và xem toàn bộ hệ thống chạy thật — bình luận, quà, người vào
phòng — mà không cần bật sóng.

```
http://localhost:3000/debug.html
```

Nhập tên một streamer VN đang live, bấm Connect. Thấy sự kiện chạy là **đường
ống đã thông**.

Việc này đáng làm **trước** buổi live đầu tiên, vì nó tách hai rủi ro ra: kết
nối TikTok có chạy không, và OBS có cấu hình đúng không. Gộp chung vào một buổi
thì lúc hỏng sẽ không biết hỏng ở đâu.

Đây cũng chính là cách thu dump để soạn danh sách chặn — không cần bạn phải live.

**Việc này không ảnh hưởng gì tới người ta.** Kết nối chỉ đọc, không đăng gì,
không thả tim, không hiện tên bạn trong phòng họ. Nó nhận đúng dữ liệu mà TikTok
vốn đã hiển thị công khai cho mọi người đang xem live đó.

Nhưng có **một ranh giới** cần giữ:

> ⛔ **Kiểm thử thì để trong máy. Đừng bấm Start Streaming.**
>
> Xem trong trình duyệt hoặc trong khung preview của OBS thì không sao. Nhưng
> phát tên và avatar người xem của streamer khác lên **kênh của bạn** là chuyện
> khác hẳn — đó là đưa dữ liệu người lạ lên sóng của mình mà không có lý do gì.

Và file dump chứa nickname, bình luận của người thật. Đó là lý do `fixtures/`
nằm trong `.gitignore`. Dùng để soạn danh sách chặn, giữ trong máy, đừng chia sẻ.

## Bước 3 — Những thứ đã cấu hình sẵn

Không cần làm gì, nhưng nên biết là có, phòng khi cần chỉnh:

**Video:** 1080×1920, 30 FPS, bitrate 3500 Kbps.

**Source `Be ca`** (Browser Source):
- 1080×1920, 30 FPS
- CSS nền trong suốt
- ❌ *Shutdown source when not visible* — **tắt**
- ❌ *Refresh browser when scene becomes active* — **tắt**

> Hai ô này quan trọng. Nếu bật, **mỗi lần đổi scene là mất sạch cá và đứt kết
> nối TikTok**.

**Source `Nhac`** (VLC Video Source):
- Trỏ vào `C:\stream-music\`
- Loop + Shuffle bật
- Âm lượng −18 dB, nằm dưới giọng nói

**Desktop Audio đang tắt tiếng** — để không phát nhầm âm thanh hệ thống lên sóng.
Cần thì bật lại trong Audio Mixer.

### Nên bật thêm

**Settings → Advanced → Browser Source Hardware Acceleration: bật.**
Không bật thì overlay chạy bằng phần mềm và sẽ giật.

## Bước 4 — Nối OBS với TikTok

1. Trên TikTok (điện thoại hoặc web), vào **Go Live**, copy **Server URL** và
   **Stream Key**
2. OBS: **Settings → Stream → Service: Custom…**
3. Dán Server URL vào ô Server, Stream Key vào ô Stream Key
4. **OK**

> ⚠️ **Coi stream key như mật khẩu.** Ai có nó cũng phát sóng lên kênh bạn được.
> Đừng để lộ khi chia sẻ màn hình.

## Bước 5 — Quay thử trước khi phát

**Đừng bấm Start Streaming ngay.** Bấm **Start Recording**, quay 2 phút, rồi xem
lại file.

Cần kiểm:

- **Có thấy bể cá không?** Nếu đen sì → CSS nền trong suốt bị sai
- **Nhạc có nghe được không, có nhỏ hơn giọng nói không?**
- **Có dải đỏ ở đầu màn hình không?** Đó là preflight báo trình duyệt của OBS
  quá cũ → cập nhật OBS
- **Cá có bơi không?** Nếu đứng im, server chưa chạy hoặc URL sai tên

Chạy được hết thì mới **Start Streaming**.

> Lúc quay thử bạn **chưa** live, nên **bể sẽ trống và console báo lỗi kết nối** —
> đúng như vậy, không phải hỏng. Lúc này chỉ kiểm bố cục, nhạc và dải đỏ.

## Bước 6 — Refresh source SAU KHI đã lên sóng ⚠️

**Đây là bước dễ bỏ sót nhất, và bỏ sót thì bể cá trống suốt buổi live.**

Overlay chỉ thử kết nối **một lần**, lúc trang được nạp. Nếu lúc đó bạn chưa
live thì nó báo lỗi rồi **nằm im luôn** — không tự thử lại. Cơ chế tự kết nối
lại chỉ xử lý trường hợp *đang chạy rồi mới đứt*, không xử lý lần đầu thất bại.

Mà thứ tự tự nhiên lại đúng là cái bẫy đó:

```
mở OBS  →  browser source nạp ngay  →  bạn chưa live  →  LỖI, nằm chết
        →  Start Streaming  →  TikTok lên sóng  →  bể vẫn trống
```

Nên phải làm đúng thứ tự này:

1. **Start Streaming** trong OBS
2. Chờ TikTok hiện bạn **đang LIVE** thật (xem trên điện thoại hoặc web)
3. Trong OBS, **chuột phải source `Be ca` → Refresh**
4. Bể cá kết nối và cá bắt đầu xuất hiện

Dấu hiệu nhận biết đã dính: sóng đã lên, có người xem, **nhưng bể trống trơn và
không con cá nào xuất hiện**. Refresh là xong.

---

## ⛔ Hai điều phải nhớ suốt buổi live

**1. Phải nói chuyện. Đừng bỏ mặc bể cá chạy một mình.**

TikTok cấm dạng nội dung *màn hình trống, ảnh tĩnh, hoặc video quay sẵn phát lặp
lâu*. Vi phạm là gỡ nội dung và cộng một gậy (hết hiệu lực sau 90 ngày).

Bể cá **không phải ảnh tĩnh** — nó động và phản ứng theo người xem thật. Nhưng
nếu bạn không có camera và cũng không nói gì, buổi live trông rất giống thứ mà
điều khoản đó nhắm tới, và người phán xử là hệ thống tự động chứ không phải bạn.

Cách an toàn: **bật micrô, nói chuyện, trả lời bình luận đều đặn.** Không cần
bật camera. Có giọng người dẫn thì đó là buổi live có người trông, chỉ là hình
nền khác thường.

**2. Nghe kỹ 15 phút đầu xem nhạc có bị tắt tiếng không.**

TikTok **dò nhạc theo thời gian thực trong lúc live** và có thể tắt tiếng hoặc
cắt sóng giữa chừng, không báo trước. Giấy phép hợp lệ **không ngăn được** hệ
thống tự động nhận nhầm.

Với cảnh không có camera, nhạc là **toàn bộ âm thanh** — bị tắt tiếng là mất cả
buổi. Thấy tiếng tự nhiên im thì đổi bài ngay. Giấy phép lưu ở
`C:\stream-music\_giay-phep\` để khiếu nại khi cần.

---

## Trong lúc live

- Con cá đầu tiên xuất hiện khi có người xem **làm bất cứ việc gì** — chỉ cần
  vào phòng là đã có cá
- Kết nối chỉ hoạt động khi bạn **đang thực sự live**. Kết nối vào phòng offline
  sẽ báo lỗi, đó là đúng
- Nếu bể cạn dần và không có cá mới, xem cửa sổ server có chữ `reconnecting`
  không

## Thu dữ liệu trong lúc live

Nên chạy server kiểu này mỗi buổi:

```powershell
$env:DUMP_EVENTS=1; npm start
```

Không tốn gì, và mỗi buổi lại làm bộ lọc tốt hơn. Sau buổi live:

```bash
node scripts/extract-comments.mjs fixtures/TENBAN.jsonl --blocked
node scripts/extract-comments.mjs fixtures/TENBAN.jsonl --words
```

`--blocked` cho biết bộ lọc đã chặn gì — **đọc kỹ mục này**. Nếu thấy câu vô hại
nào bị chặn, đó là lỗi cần sửa ngay, vì loại lỗi đó không ai báo cáo.

`--words` cho từ mới để cân nhắc thêm vào `src/filter/blocklist.js`. Mỗi lần
thêm từ, chạy `npm test` — bộ test có sẵn 16 câu thật mà từ mới **không được
phép** chạm vào. Chi tiết ở `docs/moderation.md`.

File dump chứa nickname và bình luận người thật, đã gitignore. Giữ trong máy.

---

## Bảng kiểm cuối cùng trước khi bấm Start Streaming

- [x] ~~Điền tên TikTok vào URL của source `Be ca`~~ — đã xong, `family_shop_vn`
- [ ] Server đang chạy (`$env:DUMP_EVENTS=1; npm start`), cửa sổ để yên
- [ ] **Bạn đang thực sự live trên TikTok** — kết nối vào phòng offline sẽ lỗi
- [ ] Bật Settings → Advanced → Browser Source Hardware Acceleration
- [ ] Dán Server URL + Stream Key vào Settings → Stream
- [ ] Bật bộ lọc từ khoá của TikTok: Settings → Privacy → Comments
- [ ] **Start Recording, quay 2 phút, xem lại** — rồi mới Start Streaming
- [ ] **Sau khi đã lên sóng: chuột phải `Be ca` → Refresh** — bỏ bước này là bể
      trống cả buổi
- [ ] **Bật micrô và nói chuyện** — cảnh không camera mà im lặng có thể bị coi là
      live bỏ mặc
- [ ] **Nghe 15 phút đầu** xem nhạc có bị TikTok tắt tiếng không

Đã cấu hình sẵn, không cần đụng: khung 1080×1920 @ 30fps, nền trong suốt,
*Shutdown when not visible* tắt, *Refresh when scene active* tắt, nhạc VLC trỏ
`C:\stream-music` (20 bài) ở −18 dB, Desktop Audio tắt tiếng.

## Đã kiểm thật trong OBS

Ngày 2026-08-17, OBS Studio 32.2.1 trên máy này:

| | |
|---|---|
| Chromium trong OBS | 127 — mới, không dính lỗi tương thích |
| `ctx.roundRect` | Có sẵn, không cần bản vá |
| Cảnh báo preflight | Không hiện — trình duyệt đủ điều kiện |
| ES module | Chạy, canvas dựng được |
| Khung | 1080×1920, khớp đúng, không viền đen |
| FPS trong OBS | **30**, đúng mức đã đặt |
| Socket.IO | Kết nối được |

## Lỗi thường gặp

| Hiện tượng | Nguyên nhân |
|---|---|
| **Có tim, có người vào, nhưng không có comment nào** | Kết nối đã "mỏi" — **khởi động lại server**. Xem mục dưới |
| Overlay đen sì | CSS nền trong suốt bị xoá hoặc sai |
| Overlay trắng / không có gì | Server chưa chạy — kiểm <http://localhost:3000> |
| Có nền nhưng không có cá | Sai tên TikTok trong URL, hoặc bạn chưa live |
| **Đã lên sóng rồi mà bể vẫn trống** | Overlay nạp trước khi bạn live nên kết nối hỏng và không tự thử lại → chuột phải `Be ca` → **Refresh**. Xem Bước 6 |
| Viền đen trên dưới | Độ phân giải OBS không khớp `layout=portrait` |
| Cá bơi nhưng giật | Chưa bật Browser Source Hardware Acceleration |
| Mất cá mỗi lần đổi scene | *Shutdown source when not visible* đang bật |

## ⚠️ Kết nối có thể "mỏi" một phần

Quan sát được ngày 2026-08-17 và tái hiện hai lần: một server chạy lâu **vẫn
nhận tim và người vào phòng, nhưng ngừng hẳn nhận comment**. Nghe thẳng vào
connector cùng lúc thì comment vẫn về bình thường — nên không phải TikTok ngừng
gửi, cũng không phải bộ lọc chặn.

Khởi động lại server là hết ngay.

**Vì sao thì mình chưa chứng minh được.** Kết nối không hề "đứt" — nó vẫn sống,
vẫn giao một phần sự kiện. Nghĩa là cơ chế tự kết nối lại **không kích hoạt**,
vì nó chỉ phản ứng khi mất kết nối hẳn.

Cách nhận biết và xử lý khi đang live:

1. Thấy cá vẫn xuất hiện, tim vẫn chạy, nhưng **không bong bóng chữ nào** trong
   nhiều phút, dù phòng có người nói
2. `Ctrl+C` cửa sổ server, chạy `npm start` lại
3. Trong OBS, chuột phải source `Be ca` → **Refresh**

Mất khoảng 10 giây, và bể cá dựng lại từ đầu — nhưng bậc cá thì **không mất**,
vì nó lưu ở phía server.
