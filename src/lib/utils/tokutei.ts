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
  { key: "rejected", labelVi: "Từ chối / Không đạt", labelJa: "不採用" },
  { key: "withdrawn", labelVi: "Rút hồ sơ", labelJa: "辞退" },
] as const;

export type PipelineStageKey = (typeof PIPELINE_STAGES)[number]["key"];

export const GENDER_REQUIREMENTS = [
  { value: "any", labelVi: "Nam / Nữ (Cả 2)" },
  { value: "male", labelVi: "Nam" },
  { value: "female", labelVi: "Nữ" },
] as const;

export type GenderRequirement = (typeof GENDER_REQUIREMENTS)[number]["value"];

export interface JapanPrefecture {
  name: string;
  nameJa: string;
  region: string;
}

/**
 * All 47 prefectures of Japan in standard JIS X 0401 order (01 Hokkaido -> 47 Okinawa).
 */
export const JAPAN_PREFECTURES: readonly JapanPrefecture[] = [
  // Hokkaido & Tohoku (7)
  { name: "Hokkaido", nameJa: "北海道", region: "Hokkaido & Tohoku" },
  { name: "Aomori", nameJa: "青森県", region: "Hokkaido & Tohoku" },
  { name: "Iwate", nameJa: "岩手県", region: "Hokkaido & Tohoku" },
  { name: "Miyagi", nameJa: "宮城県", region: "Hokkaido & Tohoku" },
  { name: "Akita", nameJa: "秋田県", region: "Hokkaido & Tohoku" },
  { name: "Yamagata", nameJa: "山形県", region: "Hokkaido & Tohoku" },
  { name: "Fukushima", nameJa: "福島県", region: "Hokkaido & Tohoku" },
  // Kanto (7)
  { name: "Ibaraki", nameJa: "茨城県", region: "Kanto" },
  { name: "Tochigi", nameJa: "栃木県", region: "Kanto" },
  { name: "Gunma", nameJa: "群馬県", region: "Kanto" },
  { name: "Saitama", nameJa: "埼玉県", region: "Kanto" },
  { name: "Chiba", nameJa: "千葉県", region: "Kanto" },
  { name: "Tokyo", nameJa: "東京都", region: "Kanto" },
  { name: "Kanagawa", nameJa: "神奈川県", region: "Kanto" },
  // Chubu (9)
  { name: "Niigata", nameJa: "新潟県", region: "Chubu" },
  { name: "Toyama", nameJa: "富山県", region: "Chubu" },
  { name: "Ishikawa", nameJa: "石川県", region: "Chubu" },
  { name: "Fukui", nameJa: "福井県", region: "Chubu" },
  { name: "Yamanashi", nameJa: "山梨県", region: "Chubu" },
  { name: "Nagano", nameJa: "長野県", region: "Chubu" },
  { name: "Gifu", nameJa: "岐阜県", region: "Chubu" },
  { name: "Shizuoka", nameJa: "静岡県", region: "Chubu" },
  { name: "Aichi", nameJa: "愛知県", region: "Chubu" },
  // Kansai (7)
  { name: "Mie", nameJa: "三重県", region: "Kansai" },
  { name: "Shiga", nameJa: "滋賀県", region: "Kansai" },
  { name: "Kyoto", nameJa: "京都府", region: "Kansai" },
  { name: "Osaka", nameJa: "大阪府", region: "Kansai" },
  { name: "Hyogo", nameJa: "兵庫県", region: "Kansai" },
  { name: "Nara", nameJa: "奈良県", region: "Kansai" },
  { name: "Wakayama", nameJa: "和歌山県", region: "Kansai" },
  // Chugoku (5)
  { name: "Tottori", nameJa: "鳥取県", region: "Chugoku" },
  { name: "Shimane", nameJa: "島根県", region: "Chugoku" },
  { name: "Okayama", nameJa: "岡山県", region: "Chugoku" },
  { name: "Hiroshima", nameJa: "広島県", region: "Chugoku" },
  { name: "Yamaguchi", nameJa: "山口県", region: "Chugoku" },
  // Shikoku (4)
  { name: "Tokushima", nameJa: "徳島県", region: "Shikoku" },
  { name: "Kagawa", nameJa: "香川県", region: "Shikoku" },
  { name: "Ehime", nameJa: "愛媛県", region: "Shikoku" },
  { name: "Kochi", nameJa: "高知県", region: "Shikoku" },
  // Kyushu & Okinawa (8)
  { name: "Fukuoka", nameJa: "福岡県", region: "Kyushu & Okinawa" },
  { name: "Saga", nameJa: "佐賀県", region: "Kyushu & Okinawa" },
  { name: "Nagasaki", nameJa: "長崎県", region: "Kyushu & Okinawa" },
  { name: "Kumamoto", nameJa: "熊本県", region: "Kyushu & Okinawa" },
  { name: "Oita", nameJa: "大分県", region: "Kyushu & Okinawa" },
  { name: "Miyazaki", nameJa: "宮崎県", region: "Kyushu & Okinawa" },
  { name: "Kagoshima", nameJa: "鹿児島県", region: "Kyushu & Okinawa" },
  { name: "Okinawa", nameJa: "沖縄県", region: "Kyushu & Okinawa" },
] as const;
