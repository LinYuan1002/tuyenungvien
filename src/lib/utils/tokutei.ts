export interface TokuteiSector {
  code: string;
  nameVi: string;
  nameJa: string;
}

/**
 * 16 Specified Skilled Worker (Tokutei Ginou / 特定技能) sectors.
 */
export const TOKUTEI_SECTORS: readonly TokuteiSector[] = [
  { code: "kaigo", nameVi: "Điều dưỡng (Kaigo)", nameJa: "介護" },
  { code: "building_cleaning", nameVi: "Vệ sinh tòa nhà", nameJa: "ビルクリーニング" },
  { code: "industrial_manufacturing", nameVi: "Sản xuất công nghiệp", nameJa: "工業製品製造業" },
  { code: "construction", nameVi: "Xây dựng", nameJa: "建設" },
  { code: "shipbuilding", nameVi: "Đóng tàu & Hàng hải", nameJa: "造船・舶用工業" },
  { code: "auto_repair", nameVi: "Bảo dưỡng ô tô", nameJa: "自動車整備" },
  { code: "aviation", nameVi: "Hàng không", nameJa: "航空" },
  { code: "accommodation", nameVi: "Khách sạn / Lưu trú", nameJa: "宿泊" },
  { code: "agriculture", nameVi: "Nông nghiệp", nameJa: "農業" },
  { code: "fishery", nameVi: "Ngư nghiệp", nameJa: "漁業" },
  { code: "food_beverage_manufacturing", nameVi: "Chế biến thực phẩm & Đồ uống", nameJa: "飲食料品製造業" },
  { code: "food_service", nameVi: "Nhà hàng / Ẩm thực", nameJa: "外食業" },
  { code: "road_transport", nameVi: "Vận tải đường bộ", nameJa: "自動車運送業" },
  { code: "railway", nameVi: "Đường sắt", nameJa: "鉄道" },
  { code: "forestry", nameVi: "Lâm nghiệp", nameJa: "林業" },
  { code: "wood_industry", nameVi: "Chế biến gỗ", nameJa: "木材産業" },
] as const;

export const JLPT_LEVELS = ["N1", "N2", "N3", "N4", "N5", "JFT-Basic", "NONE"] as const;
export type JlptLevel = (typeof JLPT_LEVELS)[number];

export const PIPELINE_STAGES = [
  { key: "sourcing", labelVi: "Thu thập hồ sơ", labelJa: "応募・集客" },
  { key: "screening", labelVi: "Sàng lọc AI", labelJa: "一次選考" },
  { key: "rirekisho", labelVi: "Chuẩn hóa Rirekisho", labelJa: "履歴書作成" },
  { key: "employer_review", labelVi: "Gửi doanh nghiệp", labelJa: "企業書類選考" },
  { key: "interview", labelVi: "Phỏng vấn", labelJa: "面接" },
  { key: "naitei", labelVi: "Trúng tuyển (Naitei)", labelJa: "内定" },
  { key: "coe_visa", labelVi: "Hồ sơ COE / Visa", labelJa: "在留資格手続" },
  { key: "onboarded", labelVi: "Nhập cảnh & Hỗ trợ", labelJa: "入社・支援開始" },
] as const;

export type PipelineStageKey = (typeof PIPELINE_STAGES)[number]["key"];
