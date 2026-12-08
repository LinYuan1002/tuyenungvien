import "server-only";

export interface KnowledgeArticle {
  id: string;
  topic: string;
  content: string;
}

/**
 * Verified Tokutei Ginou (特定技能) Knowledge Base for Communication AI.
 * The AI MUST ground factual answers strictly in these articles and never invent
 * unverified job orders, salaries, fees, or legal rulings.
 */
export const TOKUTEI_KNOWLEDGE_BASE: readonly KnowledgeArticle[] = [
  {
    id: "KB-01",
    topic: "Điều kiện cơ bản Tokutei Ginou 1 (特定技能1号)",
    content:
      "Ứng viên Tokutei Ginou 1 cần đủ 18 tuổi trở lên, có sức khỏe phù hợp, đạt trình độ tiếng Nhật tối thiểu JLPT N4 hoặc JFT-Basic, và đỗ kỳ thi kỹ năng chuyên ngành Tokutei (hoặc đã hoàn thành tốt chương trình Thực tập sinh kỹ năng số 2 cùng ngành nghề — được miễn thi kỹ năng và tiếng Nhật theo quy định chung). Thời hạn lưu trú tối đa của Tokutei Ginou 1 là tổng cộng 5 năm.",
  },
  {
    id: "KB-02",
    topic: "16 ngành nghề Tokutei Ginou được phép tuyển dụng",
    content:
      "Hệ thống hỗ trợ tư vấn 16 ngành Tokutei Ginou gồm: Điều dưỡng (Kaigo/介護), Vệ sinh tòa nhà, Sản xuất công nghiệp, Xây dựng, Đóng tàu & Hàng hải, Bảo dưỡng ô tô, Hàng không, Khách sạn/Lưu trú, Nông nghiệp, Ngư nghiệp, Chế biến thực phẩm & Đồ uống, Nhà hàng/Ẩm thực (Food Service/外食業), Vận tải đường bộ, Đường sắt, Lâm nghiệp, Chế biến gỗ.",
  },
  {
    id: "KB-03",
    topic: "Quy trình tuyển dụng tiêu chuẩn tại Recruitment OS",
    content:
      "Quy trình gồm 8 bước: (1) Thu thập thông tin & sàng lọc điều kiện cơ bản → (2) Chuẩn hóa hồ sơ Rirekisho tiếng Nhật → (3) Gửi hồ sơ cho doanh nghiệp tiếp nhận xét duyệt → (4) Phỏng vấn online hoặc trực tiếp → (5) Nhận thư trúng tuyển (Naitei/内定) & ký hợp đồng lao động → (6) Chuẩn bị & nộp hồ sơ COE hoặc chuyển đổi tư cách lưu trú tại Cục Xuất nhập cảnh → (7) Nhận kết quả lưu trú/visa → (8) Nhập cảnh hoặc chuyển việc và bắt đầu hỗ trợ sau nhập cảnh.",
  },
  {
    id: "KB-04",
    topic: "Giấy tờ cơ bản cần chuẩn bị",
    content:
      "Hồ sơ cơ bản thường gồm: Hộ chiếu còn hạn, CV/Rirekisho (có ảnh thẻ), chứng chỉ tiếng Nhật (JLPT/JFT-Basic), chứng chỉ đỗ kỳ thi tay nghề Tokutei (hoặc giấy chứng nhận hoàn thành TTS 3 năm + bản đánh giá Hyoka Chosho). Nếu đang cư trú tại Nhật cần bổ sung thẻ ngoại kiều (Zairyu Card) hai mặt. Danh mục giấy tờ chi tiết cho từng trường hợp cụ thể sẽ do chuyên viên hồ sơ xác nhận.",
  },
  {
    id: "KB-05",
    topic: "Chính sách lương, đơn tuyển cụ thể và chi phí",
    content:
      "Mức lương, phụ cấp, hỗ trợ nhà ở, địa điểm làm việc và chỉ tiêu tuyển dụng thay đổi theo từng đơn tuyển (Kyujinhyo) và từng tỉnh tại Nhật Bản. AI không có danh sách đơn tuyển/mức lương chính xác trừ khi được cung cấp trực tiếp trong phiên làm việc; mọi thông tin về đơn tuyển cụ thể, mức lương cam kết hoặc chi phí hồ sơ đều phải do nhân viên tuyển dụng xác minh trực tiếp.",
  },
  {
    id: "KB-06",
    topic: "Giới hạn pháp lý & các trường hợp phức tạp bắt buộc chuyển nhân viên",
    content:
      "AI tuyệt đối KHÔNG đưa ra kết luận pháp lý về: cư trú bất hợp pháp (overstay), bỏ trốn khỏi nơi thực tập, tiền án/tiền sự, bị từ chối visa/COE trước đây, tranh chấp hợp đồng lao động, nợ thuế/bảo hiểm, mang thai/sinh con trong thời gian chuyển visa, hoặc bảo lãnh gia đình sang Tokutei 2. Mọi tình huống pháp lý hoặc ngoại lệ phức tạp bắt buộc chuyển ngay cho nhân viên phụ trách / chuyên viên pháp lý xác minh.",
  },
] as const;

export function formatKnowledgeBaseForPrompt(): string {
  return TOKUTEI_KNOWLEDGE_BASE.map(
    (item) => `[${item.id}] ${item.topic}: ${item.content}`
  ).join("\n");
}
