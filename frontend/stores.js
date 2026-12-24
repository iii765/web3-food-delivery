// 示例店铺与菜品目录：浏览器挂载到 window.WEB3_FOOD_STORES，Node 测试可直接 require。
const foodStores = (() => {
  const defaultMerchants = {
    "10143": "0x9D1Df60dCD8258C023286E1dB725042b1E772435",
    "31337": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  };

  const catalog = [
    {
      id: "sichuan-bistro",
      name: "川香小馆",
      icon: "🌶️",
      tag: "川菜 · 现炒盖饭",
      deliveryFee: "0.002",
      items: [
        { id: "gongbao", name: "宫保鸡丁盖饭", desc: "花生脆爽、微辣下饭", price: "0.012" },
        { id: "mapo", name: "麻婆豆腐", desc: "花椒现磨、麻辣嫩滑", price: "0.008" },
        { id: "yuxiang", name: "鱼香肉丝", desc: "酸甜咸鲜、经典现炒", price: "0.014" },
        { id: "rice", name: "现煮米饭", desc: "五常大米、粒粒分明", price: "0.002" },
        { id: "plum", name: "冰镇酸梅汤", desc: "解辣爽口、手作熬煮", price: "0.004" },
      ],
    },
    {
      id: "burger-lab",
      name: "极速汉堡实验室",
      icon: "🍔",
      tag: "手作汉堡 · 轻食",
      deliveryFee: "0.003",
      items: [
        { id: "double-beef", name: "经典双层芝士牛肉堡", desc: "双层厚切牛肉饼 + 车打芝士", price: "0.018" },
        { id: "crispy-chicken", name: "香脆鸡腿堡", desc: "鲜炸去骨鸡腿排 + 爽脆生菜", price: "0.015" },
        { id: "truffle-fries", name: "黑松露薯条", desc: "现炸粗薯 + 黑松露蛋黄酱", price: "0.007" },
        { id: "zero-cola", name: "零度可乐", desc: "冰镇罐装 330ml", price: "0.003" },
      ],
    },
    {
      id: "onchain-tea",
      name: "链上茶社",
      icon: "🧋",
      tag: "现制茶饮 · 甜品",
      deliveryFee: "0.002",
      items: [
        { id: "earl-milk", name: "伯爵鲜奶茶", desc: "斯里兰卡红茶底 + 鲜牛乳", price: "0.009" },
        { id: "mango-pomelo", name: "杨枝甘露", desc: "芒果肉 + 西柚粒 + 椰浆", price: "0.011" },
        { id: "matcha-daifuku", name: "抹茶生巧大福", desc: "宇治抹茶 + 绵密夹心", price: "0.008" },
        { id: "iced-americano", name: "冰美式咖啡", desc: "中深烘拼配、清爽提神", price: "0.007" },
      ],
    },
  ];

  function getStores(chainId) {
    const key = String(chainId ?? "");
    const merchantAddress = Object.hasOwn(defaultMerchants, key)
      ? defaultMerchants[key]
      : defaultMerchants["10143"];
    return catalog.map(store => ({
      ...store,
      merchantAddress,
      items: store.items.map(item => ({ ...item })),
    }));
  }

  function formatOrderSummary(store, cartItems, note) {
    const lines = cartItems
      .filter(entry => entry && entry.qty > 0)
      .map(entry => `${entry.name}x${entry.qty}`);
    const base = `${store.name}：${lines.join("、")}`;
    const trimmed = String(note ?? "").trim();
    return trimmed ? `${base}（备注：${trimmed}）` : base;
  }

  return { defaultMerchants, getStores, formatOrderSummary };
})();

if (typeof module !== "undefined") module.exports = foodStores;
else window.WEB3_FOOD_STORES = foodStores;
