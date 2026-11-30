// Common Slack-style emoji shortcodes, for ":smile:" autocomplete and for typed shortcodes in messages.
// Custom workspace emoji are added on top of these (see RichText.getCustomEmojis).

export const EMOJI_SHORTCODES: Record<string, string> = {
    smile: '😄', smiley: '😃', grinning: '😀', grin: '😁', laughing: '😆', satisfied: '😆', sweat_smile: '😅', joy: '😂',
    rofl: '🤣', relaxed: '☺️', blush: '😊', innocent: '😇', slightly_smiling_face: '🙂', upside_down_face: '🙃', wink: '😉',
    relieved: '😌', heart_eyes: '😍', smiling_face_with_3_hearts: '🥰', kissing_heart: '😘', yum: '😋', stuck_out_tongue: '😛',
    stuck_out_tongue_winking_eye: '😜', zany_face: '🤪', money_mouth_face: '🤑', hugs: '🤗', hugging_face: '🤗',
    thinking: '🤔', thinking_face: '🤔', shushing_face: '🤫', zipper_mouth_face: '🤐', raised_eyebrow: '🤨', neutral_face: '😐',
    expressionless: '😑', no_mouth: '😶', smirk: '😏', unamused: '😒', roll_eyes: '🙄', grimacing: '😬', lying_face: '🤥',
    pensive: '😔', sleepy: '😪', sleeping: '😴', mask: '😷', face_with_thermometer: '🤒', nauseated_face: '🤢', sneezing_face: '🤧',
    hot_face: '🥵', cold_face: '🥶', dizzy_face: '😵', exploding_head: '🤯', cowboy_hat_face: '🤠', partying_face: '🥳',
    sunglasses: '😎', nerd_face: '🤓', confused: '😕', worried: '😟', slightly_frowning_face: '🙁', open_mouth: '😮',
    hushed: '😯', astonished: '😲', flushed: '😳', pleading_face: '🥺', frowning: '😦', anguished: '😧', fearful: '😨',
    cold_sweat: '😰', cry: '😢', sob: '😭', scream: '😱', confounded: '😖', persevere: '😣', disappointed: '😞', sweat: '😓',
    weary: '😩', tired_face: '😫', yawning_face: '🥱', triumph: '😤', rage: '😡', angry: '😠', cursing_face: '🤬',
    smiling_imp: '😈', skull: '💀', poop: '💩', hankey: '💩', clown_face: '🤡', ghost: '👻', alien: '👽', robot: '🤖',
    see_no_evil: '🙈', hear_no_evil: '🙉', speak_no_evil: '🙊',
    wave: '👋', raised_hand: '✋', hand: '✋', ok_hand: '👌', pinched_fingers: '🤌', v: '✌️', crossed_fingers: '🤞',
    love_you_gesture: '🤟', metal: '🤘', call_me_hand: '🤙', point_left: '👈', point_right: '👉', point_up: '☝️',
    point_up_2: '👆', point_down: '👇', thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', fist: '✊', punch: '👊',
    facepunch: '👊', clap: '👏', raised_hands: '🙌', open_hands: '👐', handshake: '🤝', pray: '🙏', writing_hand: '✍️',
    muscle: '💪', eyes: '👀', eye: '👁️', brain: '🧠', bow: '🙇', facepalm: '🤦', shrug: '🤷', raising_hand: '🙋',
    heart: '❤️', orange_heart: '🧡', yellow_heart: '💛', green_heart: '💚', blue_heart: '💙', purple_heart: '💜',
    black_heart: '🖤', white_heart: '🤍', broken_heart: '💔', two_hearts: '💕', sparkling_heart: '💖', heartpulse: '💗',
    fire: '🔥', sparkles: '✨', star: '⭐', star2: '🌟', dizzy: '💫', boom: '💥', collision: '💥', zap: '⚡',
    sunny: '☀️', cloud: '☁️', umbrella: '☔', snowflake: '❄️', rainbow: '🌈', ocean: '🌊',
    tada: '🎉', confetti_ball: '🎊', balloon: '🎈', gift: '🎁', birthday: '🎂', trophy: '🏆', medal: '🏅',
    first_place_medal: '🥇', rocket: '🚀', airplane: '✈️', car: '🚗', bike: '🚲', checkered_flag: '🏁',
    coffee: '☕', tea: '🍵', beer: '🍺', beers: '🍻', wine_glass: '🍷', pizza: '🍕', hamburger: '🍔', fries: '🍟',
    cake: '🍰', cookie: '🍪', apple: '🍎', banana: '🍌', popcorn: '🍿',
    white_check_mark: '✅', heavy_check_mark: '✔️', ballot_box_with_check: '☑️', x: '❌', negative_squared_cross_mark: '❎',
    warning: '⚠️', no_entry: '⛔', no_entry_sign: '🚫', question: '❓', grey_question: '❔', exclamation: '❗',
    heavy_exclamation_mark: '❗', bangbang: '‼️', interrobang: '⁉️', red_circle: '🔴', large_blue_circle: '🔵',
    green_circle: '🟢', yellow_circle: '🟡', white_circle: '⚪', black_circle: '⚫', hourglass: '⌛',
    hourglass_flowing_sand: '⏳', alarm_clock: '⏰', stopwatch: '⏱️', calendar: '📆', date: '📅', clock: '🕐',
    bulb: '💡', memo: '📝', pencil: '📝', pencil2: '✏️', pushpin: '📌', paperclip: '📎', link: '🔗', lock: '🔒',
    unlock: '🔓', key: '🔑', bell: '🔔', no_bell: '🔕', mega: '📣', loudspeaker: '📢', speech_balloon: '💬',
    thought_balloon: '💭', mag: '🔍', email: '📧', envelope: '✉️', inbox_tray: '📥', outbox_tray: '📤', package: '📦',
    chart_with_upwards_trend: '📈', chart_with_downwards_trend: '📉', bar_chart: '📊', clipboard: '📋', file_folder: '📁',
    computer: '💻', desktop_computer: '🖥️', keyboard: '⌨️', iphone: '📱', phone: '☎️', telephone_receiver: '📞',
    headphones: '🎧', microphone: '🎤', camera: '📷', video_camera: '📹', tv: '📺', moneybag: '💰', dollar: '💵',
    credit_card: '💳', gem: '💎', hammer: '🔨', wrench: '🔧', gear: '⚙️', hammer_and_wrench: '🛠️', bug: '🐛',
    lady_beetle: '🐞', shield: '🛡️', construction: '🚧', rotating_light: '🚨', house: '🏠', office: '🏢',
    100: '💯', ok: '🆗', new: '🆕', free: '🆓', up: '🆙', cool: '🆒', sos: '🆘', arrow_up: '⬆️', arrow_down: '⬇️',
    arrow_left: '⬅️', arrow_right: '➡️', arrows_counterclockwise: '🔄', repeat: '🔁', heavy_plus_sign: '➕',
    heavy_minus_sign: '➖', heavy_multiplication_x: '✖️', infinity: '♾️', recycle: '♻️',
    dog: '🐶', cat: '🐱', mouse: '🐭', rabbit: '🐰', fox_face: '🦊', bear: '🐻', panda_face: '🐼', monkey_face: '🐵',
    unicorn: '🦄', bee: '🐝', butterfly: '🦋', turtle: '🐢', snake: '🐍', fish: '🐟', whale: '🐳', dolphin: '🐬',
    seedling: '🌱', evergreen_tree: '🌲', palm_tree: '🌴', cactus: '🌵', four_leaf_clover: '🍀', rose: '🌹',
    sunflower: '🌻', cherry_blossom: '🌸', earth_asia: '🌏', globe_with_meridians: '🌐', india: '🇮🇳', flag_in: '🇮🇳',
    us: '🇺🇸', flag_us: '🇺🇸', soccer: '⚽', cricket_bat_and_ball: '🏏', basketball: '🏀', tennis: '🎾', video_game: '🎮',
    dart: '🎯', game_die: '🎲', musical_note: '🎵', notes: '🎶', art: '🎨', books: '📚', book: '📖', mortar_board: '🎓',
    zzz: '💤', sweat_drops: '💦', wave_hand: '👋', man_technologist: '👨‍💻', woman_technologist: '👩‍💻', ninja: '🥷',
    superhero: '🦸', mage: '🧙', crown: '👑', ring: '💍', lipstick: '💄', kiss: '💋', money_with_wings: '💸',
};

/** Shortcodes that start with (then contain) the query, shortest first. */
export function searchShortcodes(query: string, limit = 8): { name: string; char: string }[] {
    const q = query.toLowerCase();
    const all = Object.entries(EMOJI_SHORTCODES);
    const starts = all.filter(([name]) => name.startsWith(q));
    const contains = all.filter(([name]) => !name.startsWith(q) && name.includes(q));
    return [...starts.sort((a, b) => a[0].length - b[0].length), ...contains]
        .slice(0, limit)
        .map(([name, char]) => ({ name, char }));
}
