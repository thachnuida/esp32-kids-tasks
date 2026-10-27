import { createHash } from 'node:crypto';

// Short speech-bubble lines (max 5 words) shown above the pet, keyed by pet state.
export const PET_QUOTES = {
  normal: [
    'Chào bạn nhỏ!', 'Hôm nay vui không?', 'Mình nhớ bạn lắm!', 'Cùng làm việc nhé!',
    'Bạn giỏi quá đi!', 'Học bài chưa đó?', 'Uống nước đi nào!', 'Nhớ đánh răng nha!',
    'Mình ở đây nè!', 'Xin chào, xin chào!', 'Ngày mới tốt lành!', 'Chơi với mình đi!',
    'Bạn là số một!', 'Cố lên nào bạn!', 'Hôm nay làm gì?', 'Mình đang chờ bạn.',
    'Ôm mình một cái!', 'Gọn phòng chưa nhỉ?', 'Làm xong việc chưa?', 'Kể chuyện mình nghe!',
    'Trời hôm nay đẹp ghê!', 'Bạn thật dễ thương!', 'Mình thích bạn lắm!', 'Đọc sách cùng nhé!',
    'Sẵn sàng chưa nào?',
  ],
  happy: [
    'Vui quá đi thôi!', 'Hôm nay tuyệt ghê!', 'Hihi, mình vui lắm!', 'Cảm ơn bạn nhiều!',
    'Bạn tốt nhất luôn!', 'Yêu bạn nhiều lắm!', 'Tung tăng tung tăng!', 'Mình khỏe re nè!',
    'Cười lên nào bạn!', 'Ngày đẹp trời quá!', 'Mình hạnh phúc lắm!', 'Đập tay cái nào!',
    'Hát một bài nhé!', 'Lalala, vui ghê!', 'Được chăm sóc thích quá!', 'Bạn là bạn thân!',
  ],
  ecstatic: [
    'Siêu siêu vui luôn!', 'Tuyệt vời ông mặt trời!', 'Mình muốn bay lên!', 'Hạnh phúc nhất quả đất!',
    'Yêu bạn nhất trên đời!', 'Nhảy múa thôi nào!', 'Woa, sướng quá đi!', 'Bạn là siêu anh hùng!',
    'Mình tràn đầy năng lượng!', 'Vui như Tết luôn!', 'Không gì vui bằng!', 'Cảm ơn, mình thương lắm!',
    'Đỉnh của chóp luôn!', 'Mình sắp lên cấp!',
  ],
  bored: [
    'Chán quá đi à...', 'Chơi với mình đi mà!', 'Buồn ngủ vì chán...', 'Có gì vui không?',
    'Mình đếm sao nãy giờ.', 'Ai chơi với mình?', 'Làm gì bây giờ nhỉ?', 'Ngồi một mình hoài...',
    'Mình hơi chán đó.', 'Bấm CHƠI đi bạn!', 'Thèm đi chơi quá!', 'Kể chuyện cười đi!',
    'Ơ kìa, ai đâu rồi?', 'Hôm nay hơi nhạt...',
  ],
  sad: [
    'Mình buồn lắm...', 'Bạn quên mình rồi?', 'Huhu, chơi với mình...', 'Mình nhớ bạn quá...',
    'Ôm mình được không?', 'Trời mưa trong lòng...', 'Mình cô đơn quá...', 'Đừng bỏ mình nha...',
    'Mình muốn khóc...', 'Buồn thiu buồn thiu...', 'Cần một cái ôm...', 'Sao bạn đi lâu vậy?',
    'Mình buồn hiu à...', 'Chơi một chút nhé?',
  ],
  hungry: [
    'Mình đói rồi nè!', 'Bụng kêu ọc ọc!', 'Cho mình ăn đi!', 'Có gì ăn không?',
    'Đói bụng quá à!', 'Thèm đùi gà ghê!', 'Đến giờ ăn chưa?', 'Bấm ĂN giúp mình!',
    'Mình muốn ăn bánh!', 'Bụng đói meo rồi!', 'Ăn một miếng thôi!', 'Ọc ọc ọc ọc...',
    'Mùi gì thơm thế?', 'Đói đói đói quá!',
  ],
  starving: [
    'Đói lả rồi...', 'Cứu mình với, đói quá!', 'Hết sức rồi...', 'Cho mình ăn ngay!',
    'Mình xỉu mất thôi...', 'Bụng trống rỗng rồi...', 'Không còn sức nữa...', 'Đói hoa cả mắt...',
    'Một miếng thôi mà...', 'Mình sắp gục rồi...', 'Bát cơm đâu rồi?', 'Làm ơn, ĂN đi!',
  ],
  sick: [
    'Mình mệt quá...', 'Mình bị ốm rồi...', 'Đầu nóng quá à...', 'Cần uống thuốc...',
    'Bấm Y TẾ giúp mình!', 'Hắt xì, hắt xì!', 'Người mình đau lắm...', 'Mình cần bác sĩ...',
    'Khó chịu quá đi...', 'Cho mình nghỉ nhé...', 'Ho khụ khụ...', 'Mau khỏe lại thôi...',
    'Chăm mình chút nha...',
  ],
  sleep: [
    'Zzz... Zzz...', 'Ngủ ngon nha bạn!', 'Mơ đẹp thôi nào...', 'Khò khò khò...',
    'Suỵt, mình đang ngủ.', 'Chúc bé ngủ ngon!', 'Mai gặp lại nhé...', 'Đêm nay nhiều sao quá.',
    'Ngủ sớm mới ngoan!', 'Mơ thấy đùi gà...', 'Ấm áp quá đi...', 'Tắt đèn đi ngủ nào!',
    'Năm phút nữa thôi...',
  ],
  eating: [
    'Ngon quá đi mất!', 'Măm măm măm măm!', 'Cảm ơn bạn nhiều!', 'Ăn no căng bụng!',
    'Ngon tuyệt cú mèo!', 'Thêm một bát nữa!', 'Nhai nhai nhóp nhép...', 'Bữa ăn tuyệt vời!',
    'No rồi, sướng quá!', 'Đồ ăn ngon ghê!', 'Ăn xong chơi nhé!', 'Măm măm, thơm quá!',
  ],
  playing: [
    'Bắt được rồi nè!', 'Vui quá, chơi tiếp!', 'Ném nữa đi bạn!', 'Cuộn len của mình!',
    'Chạy vòng vòng nè!', 'Bạn chơi giỏi ghê!', 'Thêm một ván nữa!', 'Hihi, nhột quá!',
    'Đuổi bắt đi nào!', 'Chơi vui ghê luôn!', 'Mình thắng rồi nhé!', 'Vờn vờn vờn nè!',
  ],
  healing: [
    'Đỡ hơn nhiều rồi!', 'Cảm ơn bác sĩ nhỏ!', 'Hết đau rồi nè!', 'Thuốc hơi đắng nha...',
    'Mình khỏe lại rồi!', 'Dán băng xinh ghê!', 'Bạn chăm mình giỏi!', 'Khỏe như voi luôn!',
    'Không sợ tiêm đâu!', 'Thấy dễ chịu quá!', 'Sắp khỏe hẳn rồi!', 'Cảm ơn bạn nhé!',
  ],
};

// Greetings for the current part of the day (Vietnam time), mixed into normal/happy lines.
export const TIME_GREETINGS = [
  { from: 5, to: 11, quotes: ['Chào buổi sáng!', 'Dậy rồi hả bạn?', 'Ăn sáng chưa nè?', 'Buổi sáng vui vẻ!'] },
  { from: 11, to: 13, quotes: ['Chào buổi trưa!', 'Ăn trưa chưa nè?', 'Ngủ trưa chút nhé!'] },
  { from: 13, to: 18, quotes: ['Chào buổi chiều!', 'Chiều nay chơi gì?', 'Đi học về rồi hả?'] },
  { from: 18, to: 22, quotes: ['Chào buổi tối!', 'Tối nay học gì?', 'Ăn tối ngon không?', 'Sắp đến giờ ngủ!'] },
];

const QUOTE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Pick a line for the pet. Stable for 10 minutes per child + state, so the periodic
 * ESP32 refresh reuses the same JPEG instead of rendering a new one every minute.
 */
export function pickPetQuote(state, childId, now = new Date()) {
  let pool = PET_QUOTES[state] ?? PET_QUOTES.normal;
  if (state === 'normal' || state === 'happy') {
    const hour = (now.getUTCHours() + 7) % 24;
    const greetings = TIME_GREETINGS.find(slot => hour >= slot.from && hour < slot.to);
    if (greetings) pool = [...pool, ...greetings.quotes];
  }
  const window = Math.floor(now.getTime() / QUOTE_WINDOW_MS);
  const digest = createHash('sha256').update(`${childId}:${state}:${window}`).digest();
  return pool[digest.readUInt32BE(0) % pool.length];
}
