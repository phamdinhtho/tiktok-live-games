/**
 * Bộ quẻ Linh Xăm.
 *
 * Nội dung tĩnh do chùa soạn, không phải input của người xem nên không qua bộ
 * lọc. Đây là nơi duy nhất sửa lời quẻ. Giữ `poem` đúng 4 dòng ngăn bởi "
":
 * thẻ giải quẻ chia dòng theo ký tự đó.
 *
 * @module games/temple/fortunes
 */

/** @typedef {{number: number, rank: string, title: string, poem: string, meaning: string}} Fortune */

/** @type {readonly Fortune[]} */
export const FORTUNES = Object.freeze([
	{
		number: 1,
		rank: "Thượng Thượng Cát",
		title: "Nhật Xuất Đông Phương — Mặt Trời Mọc Phương Đông",
		poem: "Đông phương nhật xuất chiếu Càn Khôn\nHoa nở đầy cành rạng sắc xuân\nCông danh tài lộc đều viên mãn\nGia đạo bình an phúc lộc tồn.",
		meaning: "Mọi sự mưu cầu đều đại cát đại lợi. Công việc hanh thông, quý nhân phù trợ, gia đình hòa thuận ấm êm.",
	},
	{
		number: 8,
		rank: "Thượng Cát",
		title: "Kim Liên Khai Nở — Sen Vàng Tỏa Ngát",
		poem: "Sen vàng nở rộ giữa hồ trong\nHương thơm lan tỏa khắp non sông\nLòng thành thắp nén nhang cầu nguyện\nTrời Phật chứng tri thỏa ước mong.",
		meaning: "Tâm thiện lành ắt gặp phước báu. Cầu tài đắc tài, cầu bình an đắc bình an, bệnh tật tiêu trừ.",
	},
	{
		number: 12,
		rank: "Đại Cát",
		title: "Long Vân Tương Hội — Rồng Mây Gặp Gỡ",
		poem: "Rồng thiêng gặp hội tầng mây xanh\nVượt Vũ Môn Quan rạng rỡ danh\nThí chủ kiên tâm hành thiện đạo\nPhúc dày lộc vượng khắp gia đình.",
		meaning: "Thời vận đang lên mạnh mẽ. Thi cử đỗ đạt, kinh doanh phát đạt, gặp cơ hội lớn đổi đời.",
	},
	{
		number: 18,
		rank: "Thượng Cát",
		title: "Xuân Phong Đắc Ý — Gió Xuân Thuận Buồm",
		poem: "Thuận buồm xuôi gió vượt trùng khơi\nBến giác bình yên nắng rạng ngời\nTài lộc dồi dào nhân duyên tốt\nBốn mùa hưng thịnh rộn niềm vui.",
		meaning: "Đi xa gặp may, buôn bán thuận lợi, tình duyên êm đẹp, người thân mạnh khỏe.",
	},
	{
		number: 24,
		rank: "Trung Cát",
		title: "Vũ Quá Thiên Thanh — Mưa Tạnh Trời Trong",
		poem: "Mưa qua trời lại sáng trong ngần\nGian khó lùi xa đón phúc phần\nGiữ vững lòng thành đừng nản chí\nHoa thơm trái ngọt đến mười phân.",
		meaning: "Khó khăn cũ sắp qua đi, vận may mới đang tới. Hãy kiên nhẫn và giữ tâm bình tĩnh.",
	},
	{
		number: 36,
		rank: "Thượng Thượng Cát",
		title: "Phúc Tinh Cao Chiếu — Sao Phúc Chiếu Mệnh",
		poem: "Phúc tinh rực sáng giữa đêm rằm\nTừ bi Phật độ suốt quanh năm\nTài lộc tự nhiên về gõ cửa\nTrăm điều như ý vạn điều lành.",
		meaning: "Sao Phúc chiếu mạng, tai qua nạn khỏi, tiền tài sung túc, gia đạo hưng long.",
	},
	{
		number: 52,
		rank: "Thượng Cát",
		title: "Ngọc Xuất Côn Sơn — Ngọc Quý Phát Sáng",
		poem: "Ngọc quý Côn Sơn tỏa ánh ngời\nBấy lâu rèn giũa nay gặp thời\nTri âm tương ngộ cùng nâng đỡ\nSự nghiệp thăng hoa rạng rỡ đời.",
		meaning: "Nỗ lực bấy lâu nay sắp được đền đáp xứng đáng. Có người tốt nâng đỡ trong công việc và cuộc sống.",
	},
	{
		number: 68,
		rank: "Đại Cát",
		title: "Lộc Mã Đồng Hương — Lộc Tài Cùng Tới",
		poem: "Lộc Mã song hành đến tận nhà\nLàm ăn buôn bán nở như hoa\nTâm thành bố thí thêm công đức\nPhú quý vinh hoa khắp một nhà.",
		meaning: "Quẻ đại lợi về tài lộc và kinh doanh. Nên làm nhiều việc thiện để phúc đức càng thêm bền vững.",
	},
	{
		number: 81,
		rank: "Thượng Cát",
		title: "Nguyệt Nhập Trung Thiên — Trăng Rằm Giữa Đỉnh",
		poem: "Trăng tròn vằng vặc giữa trời thu\nSoi sáng muôn phương sạch mây mù\nTình duyên viên mãn gia đình thuận\nTâm an vạn sự chẳng ưu tư.",
		meaning: "Tình duyên và gia đạo vô cùng tốt đẹp. Người độc thân dễ gặp ý trung nhân, gia đình thêm tin vui.",
	},
	{
		number: 99,
		rank: "Thượng Thượng Cát",
		title: "Vạn Sự Viên Thành — Cửu Cửu Đại Cát",
		poem: "Chín tầng mây trắng ánh hào quang\nTừ bi Phật Tổ độ nhân gian\nThí chủ lòng thành dâng lễ bái\nTrọn đời trường thọ hưởng vinh khang.",
		meaning: "Quẻ tối thượng cát tường. Sức khỏe trường thọ, công danh hiển đạt, vạn sự viên thành.",
	},
]);
