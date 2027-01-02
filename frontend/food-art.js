// 本地原创美食缩略图与统一线性 SVG 图标库（零远程图、零第三方图标包）
(function (root) {
  function svgUri(svg) {
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.trim());
  }

  // 统一线性图标（1.8px 描边，round 端点）
  const ICON_PATHS = {
    pin: '<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.4 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.4"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.2 4.2"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2" fill="currentColor" stroke="none"/>',
    cart: '<path d="M3 4h2.2l2.1 9.5a2 2 0 0 0 2 1.5h7.6a2 2 0 0 0 1.9-1.4L20.5 7H6.2"/><circle cx="10" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    bag: '<path d="M6 8h12l1 12H5L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    home: '<path d="M3 10.8 12 3.5l9 7.3"/><path d="M5.5 9.8V20h13V9.8"/>',
    orders: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 8.5h6M9 12.5h6M9 16.5h4"/>',
    store: '<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 12v8h13v-8"/>',
    rider: '<circle cx="6.5" cy="16.5" r="3"/><circle cx="17.5" cy="16.5" r="3"/><path d="M9.5 16.5h4.2l1.8-6.5h-4l-2 3.5"/><path d="M13 7h3l2 3"/><path d="M5 10h4.5"/>',
    admin: '<rect x="3.5" y="4" width="7" height="7" rx="1.8"/><rect x="13.5" y="4" width="7" height="4.5" rx="1.5"/><rect x="13.5" y="11.5" width="7" height="8.5" rx="1.8"/><rect x="3.5" y="14" width="7" height="6" rx="1.8"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>',
    star: '<path d="m12 3.6 2.55 5.18 5.72.83-4.14 4.03.98 5.7L12 16.65l-5.11 2.69.98-5.7-4.14-4.03 5.72-.83Z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3.2 2"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    chevronLeft: '<path d="m15 6-6 6 6 6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 3.5v5h-5"/>',
    shield: '<path d="M12 3.5 5 6.5v5.2c0 4.3 3 7.8 7 8.8 4-1 7-4.5 7-8.8V6.5l-7-3Z"/><path d="m9.2 12.2 2 2 3.8-4"/>',
    user: '<circle cx="12" cy="8.2" r="3.8"/><path d="M5 19.5c.8-3.6 3.5-5.5 7-5.5s6.2 1.9 7 5.5"/>',
    link: '<path d="M14 5h5v5"/><path d="M19 5l-8.5 8.5"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7"/>',
    alert: '<path d="M12 4 3.5 19h17L12 4Z"/><path d="M12 10v4.2"/><circle cx="12" cy="16.8" r=".8" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15.4 15.4 0 0 1-3.1 3.9M6.2 6.2A16.1 16.1 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.7 0 3.2-.4 4.5-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M4 4l16 16"/>',
    camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.4-2h4.2l1.4 2h2A2.5 2.5 0 0 1 20 8.5v9A2.5 2.5 0 0 1 17.5 20h-11A2.5 2.5 0 0 1 4 17.5v-9Z"/><circle cx="12" cy="13" r="3.4"/>'
  };

  function icon(name, size, className) {
    const body = ICON_PATHS[name] || ICON_PATHS.store;
    const s = size || 18;
    const cls = className ? ` class="${className}"` : '';
    return `<svg${cls} width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // 4 个原创圆润暖色分类小插画
  function categoryIcon(key) {
    const map = {
      all: `<svg viewBox="0 0 56 56" width="44" height="44" aria-hidden="true">
        <defs><linearGradient id="cg-all" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF8A3D"/><stop offset="100%" stop-color="#FF4524"/></linearGradient></defs>
        <rect x="4" y="4" width="48" height="48" rx="16" fill="url(#cg-all)"/>
        <rect x="15" y="15" width="11" height="11" rx="3.5" fill="#fff"/>
        <rect x="30" y="15" width="11" height="11" rx="5.5" fill="#FFE0C2"/>
        <rect x="15" y="30" width="11" height="11" rx="5.5" fill="#FFE0C2"/>
        <rect x="30" y="30" width="11" height="11" rx="3.5" fill="#fff"/>
      </svg>`,
      sichuan: `<svg viewBox="0 0 56 56" width="44" height="44" aria-hidden="true">
        <defs><linearGradient id="cg-sc" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFF0E5"/><stop offset="100%" stop-color="#FFD8BF"/></linearGradient></defs>
        <rect x="4" y="4" width="48" height="48" rx="16" fill="url(#cg-sc)"/>
        <path d="M13 28h30c0 9-6.2 15-15 15s-15-6-15-15Z" fill="#FF5000"/>
        <ellipse cx="28" cy="27.5" rx="14.5" ry="5" fill="#FFF7EE"/>
        <circle cx="22" cy="27" r="3" fill="#FF3B2F"/>
        <circle cx="29" cy="25.8" r="2.8" fill="#FFB347"/>
        <circle cx="34" cy="27.8" r="2.5" fill="#2BB673"/>
        <path d="M21 18c0-2.2 1.8-3 1.8-5M28 17c0-2.4 2-3.2 2-5.2M35 18.5c0-2 1.6-2.8 1.6-4.4" stroke="#FF6A00" stroke-width="2" stroke-linecap="round" fill="none"/>
      </svg>`,
      burger: `<svg viewBox="0 0 56 56" width="44" height="44" aria-hidden="true">
        <defs><linearGradient id="cg-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFF6E5"/><stop offset="100%" stop-color="#FFE4B5"/></linearGradient></defs>
        <rect x="4" y="4" width="48" height="48" rx="16" fill="url(#cg-bg)"/>
        <path d="M13 26c0-7.5 6.7-12 15-12s15 4.5 15 12H13Z" fill="#F59E0B"/>
        <circle cx="21" cy="20" r="1.4" fill="#FFF3C4"/><circle cx="28" cy="18" r="1.4" fill="#FFF3C4"/><circle cx="35" cy="21" r="1.4" fill="#FFF3C4"/>
        <path d="M12 28.5c2-1.8 4 1.8 6 0s4 1.8 6 0 4 1.8 6 0 4 1.8 6 0 4 1.8 6 0" stroke="#16A34A" stroke-width="3" stroke-linecap="round" fill="none"/>
        <rect x="13" y="31" width="30" height="5" rx="2.5" fill="#7C2D12"/>
        <path d="M14 37.5h28c0 3.2-2.6 5.5-6 5.5H20c-3.4 0-6-2.3-6-5.5Z" fill="#F59E0B"/>
      </svg>`,
      tea: `<svg viewBox="0 0 56 56" width="44" height="44" aria-hidden="true">
        <defs><linearGradient id="cg-tea" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFECEF"/><stop offset="100%" stop-color="#FFD4D9"/></linearGradient></defs>
        <rect x="4" y="4" width="48" height="48" rx="16" fill="url(#cg-tea)"/>
        <path d="m28 11 4-3" stroke="#FF5000" stroke-width="3" stroke-linecap="round"/>
        <path d="M27.5 11v12" stroke="#FF5000" stroke-width="3" stroke-linecap="round"/>
        <path d="M18 22h20l-2.4 20a2.5 2.5 0 0 1-2.5 2.2h-10.2a2.5 2.5 0 0 1-2.5-2.2L18 22Z" fill="#FDE6C4" stroke="#E09F5A" stroke-width="1.5"/>
        <path d="M19.6 29h16.8l-1.5 13a1.5 1.5 0 0 1-1.5 1.3H22.6a1.5 1.5 0 0 1-1.5-1.3l-1.5-13Z" fill="#D98A4E"/>
        <circle cx="24" cy="39" r="2.2" fill="#4A2511"/><circle cx="29.5" cy="40" r="2.2" fill="#4A2511"/><circle cx="33.5" cy="36.5" r="1.9" fill="#4A2511"/>
        <path d="M16 21.5c0-3.5 5.4-5.5 12-5.5s12 2 12 5.5H16Z" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1.2"/>
      </svg>`
    };
    return map[key] || map.all;
  }

  // 生成高食欲感暖色食物卡片缩略图（本地 SVG Data URI）
  function buildDishSvg(opts) {
    const { bg1, bg2, accent, shape, label, sub } = opts;
    return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
        <radialGradient id="glow" cx="50%" cy="40%" r="55%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="180" height="180" rx="22" fill="url(#bg)"/>
      <circle cx="90" cy="78" r="68" fill="url(#glow)"/>
      ${shape}
      <rect x="0" y="138" width="180" height="42" fill="#171717" fill-opacity="0.06"/>
      <text x="90" y="159" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="14" font-weight="700" fill="${accent}">${label}</text>
      ${sub ? `<text x="90" y="173" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="10" fill="#666666">${sub}</text>` : ''}
    </svg>`);
  }

  const BOWL_SHAPES = {
    gongbao: `<ellipse cx="90" cy="96" rx="56" ry="30" fill="#FFFFFF"/><ellipse cx="90" cy="92" rx="48" ry="23" fill="#FFF7EB"/>
      <path d="M44 96c2 22 22 36 46 36s44-14 46-36" fill="#FF5A26"/><circle cx="72" cy="86" r="10" fill="#B45309"/><circle cx="92" cy="80" r="11" fill="#C2410C"/>
      <circle cx="110" cy="88" r="9" fill="#DC2626"/><circle cx="84" cy="97" r="9" fill="#D97706"/><circle cx="102" cy="99" r="7" fill="#16A34A"/>
      <circle cx="63" cy="95" r="5" fill="#FDE68A"/><circle cx="118" cy="94" r="4.5" fill="#FDE68A"/>
      <path d="M70 55c0-6 5-8 5-14M90 50c0-6 5-8 5-14M109 56c0-5 4-7 4-12" stroke="#FF7A3D" stroke-width="3" stroke-linecap="round" fill="none" opacity=".6"/>`,
    mapo: `<ellipse cx="90" cy="96" rx="56" ry="29" fill="#FFFFFF"/><ellipse cx="90" cy="92" rx="48" ry="23" fill="#DC2626"/>
      <path d="M44 96c2 22 22 36 46 36s44-14 46-36" fill="#B91C1C"/>
      <rect x="60" y="79" width="16" height="14" rx="4" fill="#FFFBEB"/><rect x="81" y="75" width="17" height="14" rx="4" fill="#FEF3C7"/>
      <rect x="102" y="82" width="15" height="13" rx="4" fill="#FFFBEB"/><rect x="72" y="92" width="16" height="13" rx="4" fill="#FEF3C7"/>
      <rect x="93" y="92" width="15" height="12" rx="4" fill="#FFFBEB"/>
      <circle cx="76" cy="86" r="2.6" fill="#15803D"/><circle cx="96" cy="82" r="2.6" fill="#15803D"/><circle cx="109" cy="90" r="2.6" fill="#15803D"/>`,
    yuxiang: `<ellipse cx="90" cy="96" rx="56" ry="29" fill="#FFFFFF"/><ellipse cx="90" cy="92" rx="48" ry="23" fill="#FDE6C4"/>
      <path d="M44 96c2 22 22 36 46 36s44-14 46-36" fill="#EA580C"/>
      <path d="M58 92c14-12 28-10 42 0M62 84c14-8 30-8 44 2M66 99c16-6 30-4 46-4" stroke="#B91C1C" stroke-width="6" stroke-linecap="round" fill="none"/>
      <path d="M70 86c8-4 18 2 28-2M64 96c10-2 22 4 34 0" stroke="#16A34A" stroke-width="4" stroke-linecap="round" fill="none"/>`,
    rice: `<path d="M42 86h96c-2 28-22 44-48 44s-46-16-48-44Z" fill="#FF6B35"/><ellipse cx="90" cy="86" rx="48" ry="13" fill="#FFFFFF"/>
      <path d="M49 85c6-26 76-26 82 0" fill="#FFFFFF"/>
      <ellipse cx="76" cy="74" rx="4" ry="2" fill="#E5E7EB"/><ellipse cx="94" cy="70" rx="4" ry="2" fill="#E5E7EB"/><ellipse cx="106" cy="78" rx="4" ry="2" fill="#E5E7EB"/>
      <ellipse cx="86" cy="80" rx="4" ry="2" fill="#E5E7EB"/><circle cx="90" cy="64" r="3" fill="#1F2937"/>`,
    plum: `<path d="M62 50h56l-7 76a6 6 0 0 1-6 5.5H75a6 6 0 0 1-6-5.5L62 50Z" fill="#7F1D1D"/>
      <ellipse cx="90" cy="50" rx="28" ry="7" fill="#DC2626"/>
      <rect x="74" y="62" width="14" height="14" rx="3" fill="#FEE2E2" opacity=".75" transform="rotate(-12 81 69)"/>
      <rect x="92" y="78" width="14" height="14" rx="3" fill="#FEE2E2" opacity=".65" transform="rotate(14 99 85)"/>
      <path d="M98 32 91 58" stroke="#F59E0B" stroke-width="4" stroke-linecap="round"/>`,
    doubleBeef: `<path d="M44 76c0-22 20-34 46-34s46 12 46 34H44Z" fill="#D97706"/>
      <circle cx="68" cy="56" r="2.6" fill="#FEF3C7"/><circle cx="90" cy="50" r="2.6" fill="#FEF3C7"/><circle cx="112" cy="58" r="2.6" fill="#FEF3C7"/>
      <path d="M42 82c6-4 12 4 18 0s12 4 18 0 12 4 18 0 12 4 18 0 12 4 18 0" stroke="#16A34A" stroke-width="6" stroke-linecap="round" fill="none"/>
      <rect x="44" y="86" width="92" height="10" rx="5" fill="#7C2D12"/>
      <path d="M52 94h76l-10 12-10-8-18 10-16-8-22-6Z" fill="#FACC15"/>
      <rect x="44" y="99" width="92" height="10" rx="5" fill="#6D2813"/>
      <path d="M46 111h88c0 11-7 17-16 17H62c-9 0-16-6-16-17Z" fill="#D97706"/>`,
    crispyChicken: `<path d="M45 78c0-22 20-34 45-34s45 12 45 34H45Z" fill="#F59E0B"/>
      <circle cx="72" cy="58" r="2.4" fill="#FFFBEB"/><circle cx="95" cy="53" r="2.4" fill="#FFFBEB"/><circle cx="110" cy="61" r="2.4" fill="#FFFBEB"/>
      <path d="M42 84c6-4 12 4 18 0s12 4 18 0 12 4 18 0 12 4 18 0 12 4 18 0" stroke="#22C55E" stroke-width="7" stroke-linecap="round" fill="none"/>
      <rect x="43" y="89" width="94" height="15" rx="7" fill="#EA580C"/>
      <rect x="52" y="93" width="12" height="3" rx="1.5" fill="#FDBA74"/><rect x="86" y="97" width="14" height="3" rx="1.5" fill="#FDBA74"/>
      <path d="M46 106h88c0 11-7 17-16 17H62c-9 0-16-6-16-17Z" fill="#F59E0B"/>`,
    truffleFries: `<rect x="56" y="42" width="12" height="58" rx="4" fill="#FACC15" transform="rotate(-10 62 71)"/>
      <rect x="74" y="34" width="12" height="62" rx="4" fill="#F59E0B" transform="rotate(-3 80 65)"/>
      <rect x="92" y="36" width="12" height="60" rx="4" fill="#FACC15" transform="rotate(4 98 66)"/>
      <rect x="108" y="44" width="12" height="56" rx="4" fill="#EAB308" transform="rotate(11 114 72)"/>
      <path d="M52 78h76l-8 46a6 6 0 0 1-6 5H66a6 6 0 0 1-6-5l-8-46Z" fill="#DC2626"/>
      <circle cx="90" cy="102" r="10" fill="#FEF3C7"/><text x="90" y="106" text-anchor="middle" font-size="11" font-weight="800" fill="#DC2626">F</text>`,
    zeroCola: `<rect x="64" y="38" width="52" height="88" rx="12" fill="#1F2937"/>
      <rect x="64" y="38" width="52" height="10" rx="5" fill="#9CA3AF"/>
      <rect x="64" y="64" width="52" height="30" fill="#DC2626"/>
      <path d="M74 79c8-8 24 8 32 0" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round" fill="none"/>
      <rect x="72" y="48" width="6" height="68" rx="3" fill="#FFFFFF" opacity=".18"/>`,
    earlMilk: `<path d="M90 36l8-10" stroke="#FF5000" stroke-width="5" stroke-linecap="round"/>
      <path d="M62 48h56l-7 76a6 6 0 0 1-6 5H75a6 6 0 0 1-6-5L62 48Z" fill="#FDE6C4"/>
      <path d="M65 72h50l-4 52a5 5 0 0 1-5 4H74a5 5 0 0 1-5-4l-4-52Z" fill="#C67C4E"/>
      <path d="M60 46c0-8 14-12 30-12s30 4 30 12H60Z" fill="#FFFFFF"/>
      <circle cx="77" cy="116" r="5" fill="#3E2012"/><circle cx="90" cy="119" r="5" fill="#3E2012"/><circle cx="102" cy="114" r="5" fill="#3E2012"/>`,
    mangoPomelo: `<path d="M60 52h60l-8 72a6 6 0 0 1-6 5H74a6 6 0 0 1-6-5L60 52Z" fill="#FEF08A"/>
      <path d="M63 72h54l-5 51a5 5 0 0 1-5 4H73a5 5 0 0 1-5-4l-5-51Z" fill="#F59E0B"/>
      <rect x="70" y="58" width="14" height="12" rx="3" fill="#FDE047"/><rect x="92" y="60" width="14" height="11" rx="3" fill="#F97316"/>
      <circle cx="80" cy="108" r="3.5" fill="#FFFFFF" opacity=".9"/><circle cx="96" cy="112" r="3.5" fill="#FFFFFF" opacity=".9"/><circle cx="106" cy="100" r="3" fill="#FEE2E2"/>`,
    matchaDaifuku: `<ellipse cx="90" cy="108" rx="52" ry="18" fill="#FFFFFF"/>
      <path d="M52 102c0-26 16-40 38-40s38 14 38 40c0 8-12 14-38 14s-38-6-38-14Z" fill="#84CC16"/>
      <ellipse cx="90" cy="70" rx="22" ry="10" fill="#A3E635"/>
      <circle cx="90" cy="101" r="14" fill="#3F2212"/>`,
    icedAmericano: `<path d="M62 46h56l-7 78a6 6 0 0 1-6 5H75a6 6 0 0 1-6-5L62 46Z" fill="#3B2314"/>
      <path d="M64 56h52l-3 28H67l-3-28Z" fill="#6F4E37"/>
      <rect x="73" y="60" width="14" height="14" rx="3" fill="#E5E7EB" opacity=".6" transform="rotate(-10 80 67)"/>
      <rect x="93" y="66" width="14" height="14" rx="3" fill="#E5E7EB" opacity=".55" transform="rotate(14 100 73)"/>
      <path d="M59 44h62v6H59z" rx="3" fill="#FFFFFF"/><path d="M98 28l-6 26" stroke="#FF5000" stroke-width="4" stroke-linecap="round"/>`
  };

  const DISH_ART = {
    gongbao: { bg1: "#FFF3EB", bg2: "#FFDCC7", accent: "#B43700", shape: BOWL_SHAPES.gongbao, label: "宫保鸡丁", sub: "现炒盖饭" },
    mapo: { bg1: "#FFF0EC", bg2: "#FFD1C8", accent: "#991B1B", shape: BOWL_SHAPES.mapo, label: "麻婆豆腐", sub: "麻辣嫩滑" },
    yuxiang: { bg1: "#FFF4E8", bg2: "#FFE0BD", accent: "#9A3412", shape: BOWL_SHAPES.yuxiang, label: "鱼香肉丝", sub: "酸甜咸鲜" },
    rice: { bg1: "#FFF9F2", bg2: "#FFE8D1", accent: "#9A3412", shape: BOWL_SHAPES.rice, label: "现煮米饭", sub: "五常大米" },
    plum: { bg1: "#FFF1F2", bg2: "#FFD5DA", accent: "#881337", shape: BOWL_SHAPES.plum, label: "冰镇酸梅汤", sub: "解辣爽口" },
    "double-beef": { bg1: "#FFF8EB", bg2: "#FFE4B8", accent: "#92400E", shape: BOWL_SHAPES.doubleBeef, label: "双层牛肉堡", sub: "厚切多汁" },
    "crispy-chicken": { bg1: "#FFF6E6", bg2: "#FFDFB0", accent: "#9A3412", shape: BOWL_SHAPES.crispyChicken, label: "香脆鸡腿堡", sub: "鲜炸去骨" },
    "truffle-fries": { bg1: "#FFFBEB", bg2: "#FDE68A", accent: "#92400E", shape: BOWL_SHAPES.truffleFries, label: "黑松露薯条", sub: "现炸粗薯" },
    "zero-cola": { bg1: "#F3F4F6", bg2: "#E5E7EB", accent: "#1F2937", shape: BOWL_SHAPES.zeroCola, label: "零度可乐", sub: "冰镇 330ml" },
    "earl-milk": { bg1: "#FFF5EC", bg2: "#F9DFC7", accent: "#7C2D12", shape: BOWL_SHAPES.earlMilk, label: "伯爵鲜奶茶", sub: "现萃茶底" },
    "mango-pomelo": { bg1: "#FFFBE6", bg2: "#FEF08A", accent: "#854D0E", shape: BOWL_SHAPES.mangoPomelo, label: "杨枝甘露", sub: "鲜果椰浆" },
    "matcha-daifuku": { bg1: "#F3FBE9", bg2: "#DCF3B8", accent: "#3F6212", shape: BOWL_SHAPES.matchaDaifuku, label: "抹茶大福", sub: "生巧夹心" },
    "iced-americano": { bg1: "#F5F0EC", bg2: "#E6D8CC", accent: "#431407", shape: BOWL_SHAPES.icedAmericano, label: "冰美式咖啡", sub: "中深烘焙" }
  };

  const STORE_DEFAULT_DISH = {
    "sichuan-bistro": "gongbao",
    "burger-lab": "double-beef",
    "onchain-tea": "earl-milk"
  };

  const DISH_NAME_MAP = [
    [/宫保/, "gongbao"],
    [/麻婆|豆腐/, "mapo"],
    [/鱼香/, "yuxiang"],
    [/酸梅/, "plum"],
    [/牛肉堡|双层/, "double-beef"],
    [/鸡腿堡|汉堡/, "crispy-chicken"],
    [/薯条/, "truffle-fries"],
    [/可乐/, "zero-cola"],
    [/奶茶|伯爵/, "earl-milk"],
    [/杨枝甘露|芒果/, "mango-pomelo"],
    [/大福|抹茶/, "matcha-daifuku"],
    [/美式|咖啡/, "iced-americano"],
    [/米饭/, "rice"],
  ];

  function getDishThumb(item, store) {
    const id = item && item.id;
    if (id && Object.hasOwn(DISH_ART, id)) {
      return buildDishSvg(DISH_ART[id]);
    }
    const name = String((item && item.name) || "");
    for (const [pattern, key] of DISH_NAME_MAP) {
      if (pattern.test(name) && Object.hasOwn(DISH_ART, key)) {
        return buildDishSvg(DISH_ART[key]);
      }
    }
    const label = String(name || (store && store.name) || "甄选美食").slice(0, 5);
    return buildDishSvg({
      bg1: "#FFF3EB",
      bg2: "#FFE0C9",
      accent: "#B43700",
      shape: BOWL_SHAPES.gongbao,
      label,
      sub: "现点现做"
    });
  }

  function getStoreThumb(store) {
    if (store && Object.hasOwn(STORE_DEFAULT_DISH, store.id)) {
      return buildDishSvg(DISH_ART[STORE_DEFAULT_DISH[store.id]]);
    }
    const label = String((store && store.name) || "入驻门店").slice(0, 5);
    return buildDishSvg({
      bg1: "#FFF4EB",
      bg2: "#FFDCC2",
      accent: "#B43700",
      shape: BOWL_SHAPES.rice,
      label,
      sub: "热食直达"
    });
  }

  function storeCategoryKey(store) {
    if (!store) return "all";
    if (store.id === "sichuan-bistro") return "sichuan";
    if (store.id === "burger-lab") return "burger";
    if (store.id === "onchain-tea") return "tea";
    const text = `${store.tag || ""} ${store.name || ""}`;
    if (/茶|咖啡|饮|甜品/.test(text)) return "tea";
    if (/堡|轻食|薯条|炸鸡/.test(text)) return "burger";
    return "sichuan";
  }

  const api = { icon, categoryIcon, getDishThumb, getStoreThumb, storeCategoryKey };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WEB3_FOOD_ART = api;
})(typeof window !== "undefined" ? window : globalThis);
