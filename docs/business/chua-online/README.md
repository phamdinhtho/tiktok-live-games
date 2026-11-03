# Chùa Linh Ứng Online — tài liệu sản phẩm

Thư mục này chỉ chứa **business**: sản phẩm hứa gì với người xem và streamer, và
luật chơi. Không có code. Phần kỹ thuật nằm ở
[`docs/adr/003-temple-ritual-scene.md`](../../adr/003-temple-ritual-scene.md) và
code trong [`public/games/temple/`](../../../public/games/temple/).

Khi sửa luật ở đây, sửa luôn
[`public/games/temple/config.js`](../../../public/games/temple/config.js): đó là nơi
luật được mã hóa, và hai nơi phải khớp nhau.

---

## Sản phẩm là gì

Một buổi lễ Phật trực tuyến trên TikTok Live, khung dọc 9:16. Chính điện Đức Phật
A Di Đà ở giữa; mỗi người đang xem là **một Phật tử áo lam** quỳ trong đạo tràng.
Bình luận, thả tim, chia sẻ và tặng quà đều là một hành động lễ Phật có thật trên
màn hình.

Ba điều làm nên sản phẩm:

1. **Có mặt là có chỗ quỳ.** Vào phòng, hoặc chỉ cần một bình luận, là có một Phật
   tử mang tên mình. Không phải tặng quà mới được lên hình.
2. **Công đức quyết định chỗ ngồi.** Ai nhiều công đức nhất ngồi 6 đệm quỳ phía
   trước, hiện số hạng. Quà làm tăng công đức nhanh nhất, nên người tặng quà tự
   nhiên được nổi bật.
3. **Phản hồi ngay.** Hành động nào cũng có hiệu ứng trong chưa đầy hai giây:
   khói hương, tiếng sóng chuông, chữ "+Công Đức" bay lên.

Ảnh tham chiếu thiết kế: [`reference/obs-9x16.png`](reference/obs-9x16.png) và
[`reference/fortune-card.png`](reference/fortune-card.png). Đây là ảnh của bản mẫu
ban đầu, chỉ để so bố cục: bản hiện tại không còn thẻ tiêu đề góc trên trái.

---

## Người xem làm gì, nhận gì

| Hành động của người xem | Điều xảy ra trên chính điện | Công đức |
| :--- | :--- | :---: |
| Vào phòng (lần đầu trong buổi) | Phật tử hiện ra ở chỗ quỳ, có vòng sáng chào | +1 |
| Thả tim | Gõ mõ, cả đạo tràng cúi lạy một lượt, hoa sen bay lên | +1 mỗi tim (tối đa 15 mỗi lượt) |
| Chia sẻ | Thỉnh Đại Hồng Chung, sóng chuông vàng lan ra, đạo tràng cúi lạy | +10 |
| Bình luận **thắp hương**, **dâng hương**, **bái Phật**, **lạy Phật**, hoặc bình luận **mở đầu bằng chữ "cầu"** (vd. "cầu bình an") | Phật tử bước dọc thảm đỏ lên lư hương, quỳ lạy 3 lạy; thêm 3 nén hương | +15 |
| Bình luận có **cầu** ở giữa câu (vd. "con xin cầu an"), **nguyện**, **chúc**, **nam mô**, **a di đà**, **bình an**, **tài lộc** | Bước lên lễ Phật, thả sớ cầu an mang đúng lời khấn bay lên | +10 |
| Bình luận **xin xăm**, **gieo quẻ**, **rút quẻ**, **xin quẻ**, **quẻ** | Lắc ống xăm, mở tờ giải quẻ giữa màn hình | +10 |
| Bình luận **thỉnh chuông**, **chuông** | Thỉnh chuông, đạo tràng cúi lạy | +10 |
| Bình luận **gõ mõ**, **tụng kinh** | Gõ mõ 3 nhịp, đạo tràng cúi lạy | +3 |
| Bình luận khác (từ 3 ký tự trở lên) | Phật tử cúi lạy tại chỗ, thêm 1 nén hương | +5 |

Gõ có dấu hay không dấu đều được ("xin xăm" / "xin xam"). Một số từ dễ nhầm với từ
thường ngày ("cầu", "quẻ", "chuông", "chúc") chỉ được nhận khi gõ đủ dấu, hoặc khi
cả câu gõ không dấu, để "chương trình hay quá" không bị tính là thỉnh chuông.

---

## Quà tặng thành lễ vật

Tính theo **tổng số xu** của món quà (một chuỗi 20 bông hồng là 20 xu).

| Tổng xu | Lễ vật | Hiệu ứng | Công đức |
| :--- | :--- | :--- | :---: |
| 1 – 4 | Đài Hoa Sen Vàng | Bước lên dâng hoa, thắp 3 nén hương | +20 mỗi xu |
| 5 – 19 | Đèn Lưu Ly Trí Tuệ | Dâng đèn, thỉnh chuông | +30 mỗi xu |
| 20 – 99 | Mâm Ngũ Quả Cát Tường | Dâng mâm, thỉnh chuông | +30 mỗi xu |
| 100 trở lên | **Đại Lễ Kim Long Chầu Phật** | Biển đỏ vàng giữa màn hình, mưa hoa sen, hào quang bừng sáng, đạo tràng đồng loạt cúi lạy | +50 mỗi xu |

Người tặng quà được giữ chỗ ngồi 5 phút: không bị nhường chỗ cho người mới vào
khi chính điện đã đủ người.

---

## Công đức và chỗ ngồi

- **46 chỗ** (chế độ ngay hàng): 6 đệm quỳ phía trước, 40 chỗ hai bên thảm đỏ. Chế độ chen chúc chứa **76 người**: 6 đệm quỳ và 70 chỗ ở hai bên, 35 mỗi bên. Chỗ trống được lấp bằng
  Phật tử vô danh để buổi live mới mở không trông vắng. Họ không phải người xem.
- Xếp theo công đức giảm dần. Bằng điểm thì người đến trước ngồi trước.
- 6 đệm quỳ và 18 chỗ gần thảm nhất luôn hiện tên. Chỗ còn lại hiện tên khi vừa
  vào hoặc vừa có hành động.
- Chính điện đầy thì người ít công đức nhất, im lâu nhất, nhường chỗ. Người đó vẫn
  tích công đức và quay lại là có chỗ.
- Im lặng 20 phút thì rời chỗ. Công đức không mất.
- **Bảng công đức** (góc trên trái) hiện top 10. Góc trên bên phải hiện tổng số
  nén hương và tổng công đức của buổi live; ngay dưới là một cột nhỏ gồm người vừa
  hành lễ (kèm công đức) và 3 thẻ gợi ý cách dâng (hương, cầu phúc, hoa sen). Tất cả
  nằm ở hai mép, không che tượng Phật.
- Những người đã tặng quà ở các buổi trước được dựng lại vị thế từ tổng xu đã tặng
  (mỗi xu tương đương 20 công đức). Người chỉ bình luận bắt đầu từ 0 mỗi buổi.

## Hai cách xếp Phật tử

- **Ngay hàng** (mặc định): chỗ ngồi thẳng hàng; mỗi lúc một người bước lên lễ, người sau xếp hàng chờ (tối đa 3).
- **Chen chúc**: hai bên đông hơn (70 chỗ thay vì 40), xô lệch, to hơn, đè lên nhau cho cảm giác đông; ai thắp hương, cầu nguyện hay dâng quà cũng bước lên cùng lúc (tối đa 8 người trên thảm), mỗi người một làn, một tốc độ, rồi quỳ sát nhau trước lư hương. 6 đệm quỳ phía trước vẫn thẳng hàng để bảng xếp hạng dễ đọc.

Streamer chọn bằng `&hall=crowd` trên link overlay.

## Chống lạm dụng

- Mỗi người một hành động lễ mỗi 3,5 giây. Bình luận vẫn hiện, nhưng không tính
  công đức.
- Mỗi người một lần xin xăm mỗi phút, để tờ quẻ không chiếm màn hình.
- Một lượt thả tim tính tối đa 15 công đức.
- Người đi lễ xếp hàng chờ (tối đa 3). Hàng dài thì các lễ được chạy nhanh hơn;
  lễ lớn luôn được ưu tiên.
- Bình luận hiện lên màn hình đã qua bộ lọc nội dung của hệ thống. Bình luận bị chặn
  không tạo ra hành động nào.

---

## Bộ quẻ Linh Xăm

**10 quẻ**, mỗi quẻ có số, hạng (Thượng Thượng Cát, Đại Cát, Thượng Cát, Trung
Cát), tên, bài thơ 4 câu và lời bàn. Quẻ được chọn ngẫu nhiên. Muốn sửa lời quẻ
hoặc thêm quẻ: sửa
[`public/games/temple/fortunes.js`](../../../public/games/temple/fortunes.js), giữ
bài thơ đúng 4 dòng.

Tờ quẻ hiện sau khoảng 1,6 giây lắc xăm, giữ 12 giây. Nhiều người xin cùng lúc thì
xếp hàng, tối đa 3 tờ.

---

## Streamer dùng thế nào

- Tạo link từ trang chủ, chọn **Chùa Online**, nhập tên TikTok.
- Trong OBS, thêm Browser Source, đặt kích thước **1080 × 1920**.
- Mặc định: có chính điện, không có âm thanh.
  - `&audio=1` bật tiếng chuông, mõ, chuông ngọc (tổng hợp, không dùng bản ghi nào).
  - `&bg=none` bỏ hình chính điện, chỉ còn Phật tử và hiệu ứng trên video của bạn.
  - `&hud=0` ẩn các thanh thông tin. `&safe=1` chỉ hiện tên, không hiện lời bình luận.
- Danh sách đầy đủ tham số: [`docs/local-dev.md`](../../local-dev.md).

---

## So với bản mẫu ban đầu

Giữ nguyên: chính điện, Phật tử 8 tư thế, luật công đức, bộ quẻ, tờ giải quẻ,
Đại Lễ Kim Long, bảng công đức. (Bản mẫu gọi là "Tấm Lòng Thành" và đặt ở góc dưới phải.)

Khác hoặc chưa có:

| Bản mẫu | Hiện tại |
| :--- | :--- |
| Giọng đọc AI (ZeroTTS Mai Chi) đọc lời khấn và lời quẻ | **Chưa có.** Cần thêm tiến trình Python ngoài hệ thống |
| Nhạc nền "Nam Mô A Di Đà Phật" | **Bỏ.** Bản ghi có quyền tác giả chưa rõ, streamer có thể bị cảnh cáo bản quyền. Streamer tự phát nhạc qua OBS |
| Theo dõi (follow) cũng thỉnh chuông | **Chưa có.** Hệ thống chưa gửi sự kiện follow, hiện chỉ chia sẻ mới thỉnh chuông |
| Trang quản trị, gọi lệnh bằng JSON-RPC | Bỏ. Thử bằng chế độ mock ở `docs/local-dev.md` |
| Công đức lưu mãi mãi cho mọi người | Chỉ người từng tặng quà được nhớ qua các buổi live |
| Thẻ tiêu đề "Chùa Linh Ứng Online" góc trên trái | Đã bỏ theo yêu cầu |

## Việc còn mở

- **Nguồn gốc hình ảnh chưa được ghi lại.** Hình chính điện và 8 hình Phật tử đến từ
  bản mẫu mà không có thông tin tác giả hay giấy phép. Cần xác nhận trước khi phát
  hành bản dựng cho người khác (xem `docs/upstream.md`).
- Chưa kiểm thử với một buổi live thật. Các con số (mức xu, thời gian chờ, ngưỡng
  hạng) lấy từ bản mẫu, chưa được hiệu chỉnh theo dữ liệu thực.
