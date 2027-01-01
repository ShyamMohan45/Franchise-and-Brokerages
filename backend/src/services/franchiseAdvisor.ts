import { z } from 'zod';
import { FranchiseListing } from '../models/FranchiseListing';

const city = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]+$/u);
const money = z.number().int().positive().max(100_000_000_000);
const language = z.enum(['en', 'hi', 'mix']);
const search = z
  .object({
    budget: money.optional(),
    city: city.optional(),
    sector: z.enum(['food', 'retail', 'education', 'fitness', 'beauty', 'health']).optional(),
  })
  .strict();
export const advisorRequest = z
  .object({
    role: z.string().max(32).optional(), // Legacy callers may send this. Never use it for access.
    message: z.string().trim().min(1).max(500),
    language: language.optional(),
    filters: search.optional(),
    action: z.enum(['search', 'roi']).optional(),
    estimate: z
      .object({ investment: money, profit: z.number().int().min(-100_000_000_000).max(100_000_000_000) })
      .strict()
      .optional(),
  })
  .strict();

type Input = z.infer<typeof advisorRequest>;
type Filters = z.infer<typeof search>;
type Copy = [string, string, string];
const topics: { examples: string[]; answer: Copy; link: string }[] = [
  {
    examples: [
      'password',
      'पासवर्ड',
      'forgot password',
      'password reset login sign in',
      'password bhool gaya',
      'पासवर्ड भूल गया',
      'लॉगिन',
    ],
    link: '/forgot-password',
    answer: [
      'Use your registered email to request a reset link. Check spam, then set a new password and sign in. Never share the link here.',
      'रजिस्टर्ड ईमेल पर रीसेट लिंक मँगाएँ। स्पैम भी देखें। नया पासवर्ड बनाकर लॉग इन करें। लिंक यहाँ साझा न करें।',
      'Registered email par reset link maangein. Spam check karein, phir naya password bana kar login karein. Link yahan share na karein.',
    ],
  },
  {
    examples: [
      'register',
      'sign up',
      'create account',
      'पंजीकरण',
      'register sign up create account',
      'registration',
      'registration join investor franchisor',
      'account kaise banaye',
      'रजिस्टर खाता बनाना',
    ],
    link: '/register',
    answer: [
      'Choose Investor to apply or Franchisor to list a brand. Register and verify your email. A Super Admin creates broker accounts.',
      'आवेदन के लिए Investor या अपना ब्रांड लिस्ट करने के लिए Franchisor चुनें। ईमेल सत्यापित करें। ब्रोकर खाता Super Admin बनाता है।',
      'Apply karne ke liye Investor ya brand list karne ke liye Franchisor chunein. Email verify karein. Broker account Super Admin banata hai.',
    ],
  },
  {
    examples: [
      'listing',
      'list my brand',
      'publish franchise listing',
      'sell franchise',
      'brand list kaise karu',
      'लिस्टिंग प्रकाशित',
      'ब्रांड जोड़ना',
    ],
    link: '/for-businesses',
    answer: [
      'Complete your business profile, then create a franchise opportunity. Add the investment range, fees and locations. Submit it for admin review before publishing.',
      'बिज़नेस प्रोफ़ाइल पूरी करके नई लिस्टिंग बनाएँ। निवेश, फीस और शहर भरें। प्रकाशन से पहले एडमिन को समीक्षा के लिए भेजें।',
      'Business profile complete karke opportunity banayein. Investment range, fees aur locations bharein. Publish karne se pehle admin review ke liye bhejein.',
    ],
  },
  {
    examples: ['apply for franchise', 'submit application', 'apply kaise karu', 'आवेदन कैसे करें'],
    link: '/franchises',
    answer: [
      'Sign in as an investor, open a published listing and choose Apply for Franchise. Enter your city, available capital and experience, then review consent.',
      'Investor खाते से किसी प्रकाशित लिस्टिंग पर Apply for Franchise चुनें। शहर, पूँजी और अनुभव भरकर सहमति की शर्तें पढ़ें।',
      'Investor login se published listing kholein aur Apply for Franchise chunein. City, capital aur experience bharein, phir consent padhein.',
    ],
  },
  {
    examples: [
      'deal room',
      'nda',
      'confidential documents',
      'due diligence',
      'agreement otp',
      'डील रूम',
      'दस्तावेज़',
    ],
    link: '/login',
    answer: [
      'After the introduction, open your private deal room. Accept the NDA to review documents. OTP confirmation records the terms. The signed contract still needs final approval.',
      'परिचय के बाद निजी डील रूम खोलें। NDA स्वीकार करके दस्तावेज़ देखें। OTP से शर्तों की पुष्टि होती है। हस्ताक्षरित अनुबंध की अंतिम मंज़ूरी अलग है।',
      'Introduction ke baad private deal room mein NDA accept karke documents dekhein. OTP se terms confirm hoti hain. Signed agreement ki final approval alag hai.',
    ],
  },
  {
    examples: ['fdd', 'disclosure document', 'disclosure items', 'एफडीडी'],
    link: '/faq',
    answer: [
      'An FDD is a franchise disclosure document. Review initial costs, ongoing fees, territory restrictions and renewal terms with a qualified adviser.',
      'FDD में फ्रैंचाइज़ी की जानकारी होती है। शुरुआती लागत, फीस, क्षेत्र की सीमाएँ और नवीनीकरण की शर्तें विशेषज्ञ के साथ जाँचें।',
      'FDD mein franchise ki details hoti hain. Initial cost, ongoing fees, territory aur renewal terms expert ke saath check karein.',
    ],
  },
  {
    examples: ['sop', 'sops', 'operations manual', 'store procedures', 'एसओपी'],
    link: '/for-businesses',
    answer: [
      'SOPs are written operating instructions. Start with opening, hygiene, inventory, service and closing checklists. Store brand manuals in your private dashboard.',
      'SOP रोज़ के काम के लिखित निर्देश हैं। स्टोर खोलने, सफ़ाई, स्टॉक, सेवा और बंद करने की चेकलिस्ट बनाएँ।',
      'SOP daily operations ke written steps hain. Opening, hygiene, stock, service aur closing ki checklists banayein.',
    ],
  },
  {
    examples: [
      'लागत',
      'खर्च',
      'calculator',
      'franchise cost',
      'capex',
      'investment cost',
      'kitna kharcha',
      'लागत खर्च',
    ],
    link: '/calculator',
    answer: [
      'Budget for franchise fees, deposit, fit-out, equipment, initial stock and working capital. Check which items the quoted investment already includes.',
      'फ्रैंचाइज़ी फीस, जमा राशि, इंटीरियर, उपकरण, स्टॉक और कार्यशील पूँजी जोड़ें। पहले से शामिल खर्च दोबारा न जोड़ें।',
      'Fee, deposit, interiors, equipment, stock aur working capital jodein. Pehle se included cost dobara na jodein.',
    ],
  },
  {
    examples: [
      'contact',
      'broker',
      'ब्रोकर',
      'broker contact',
      'talk to broker',
      'support',
      'meeting',
      'ब्रोकर से बात',
      'मदद',
    ],
    link: '/contact',
    answer: [
      'Use the contact page to request a call. Include your city, budget and preferred sector. Nothing has been sent from this chat.',
      'कॉल के लिए संपर्क पेज पर शहर, बजट और पसंदीदा क्षेत्र बताएँ। इस चैट से कोई अनुरोध नहीं भेजा गया।',
      'Contact page par city, budget aur sector ke saath callback request karein. Chat se koi request send nahi hui hai.',
    ],
  },
  {
    examples: ['compare', 'compare franchises', 'compare brands', 'comparison', 'तुलना'],
    link: '/compare',
    answer: [
      'Compare investment ranges, fees, territory and space requirements. Verify operating costs directly with each brand.',
      'निवेश, फीस, क्षेत्र और जगह की ज़रूरत की तुलना करें। संचालन लागत ब्रांड से जाँचें।',
      'Investment range, fees, territory aur space compare karein. Operating costs brand se confirm karein.',
    ],
  },
  {
    examples: ['trademark', 'franchise law', 'legal advice', 'कानून', 'ट्रेडमार्क'],
    link: '/contact',
    answer: [
      'Ask the brand for proof of trademark ownership and licensing terms. Have a qualified lawyer review the agreement before signing.',
      'ब्रांड से ट्रेडमार्क स्वामित्व और लाइसेंस की जानकारी माँगें। हस्ताक्षर से पहले वकील से अनुबंध जाँच कराएँ।',
      'Brand se trademark ownership aur licence terms maangein. Sign karne se pehle lawyer se agreement review karayein.',
    ],
  },
];

// Small local retrieval index. Only curated text can be returned, never user-supplied instructions.
function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}\p{M}]+/gu) || []);
}
const examples = topics.flatMap((topic) => topic.examples.map((s) => ({ topic, terms: words(s) })));
const weights = new Map<string, number>();
for (const { terms } of examples) for (const word of terms) weights.set(word, (weights.get(word) || 0) + 1);
for (const [word, n] of weights) weights.set(word, Math.log(1 + examples.length / n) ** 2);
function relevantTopic(query: string) {
  const tokens = words(query);
  let best = 0.54;
  let result: (typeof topics)[number] | undefined;
  for (const { terms, topic } of examples) {
    let overlap = 0,
      total = 0,
      count = 0;
    for (const term of terms) {
      const weight = weights.get(term)!;
      total += weight;
      if (tokens.has(term)) {
        overlap += weight;
        count++;
      }
    }
    if ((terms.size === 1 || count >= 2) && overlap / total > best) {
      best = overlap / total;
      result = topic;
    }
  }
  return result;
}

const sectors = {
  food: /food|chai|tea\b|beverage|café|cafe|restaurant|dining|bakery|qsr|coffee|फ़ूड|फूड|कैफे|खाना/i,
  fitness: /fitness|gym|yoga|जिम|फिटनेस/i,
  retail: /retail|fashion|apparel|clothing|clothes|रिटेल|फैशन/i,
  education: /education|school|edtech|coaching|शिक्षा|स्कूल/i,
  beauty: /salon|beauty|spa\b|सैलून|ब्यूटी/i,
  health: /health|medical|pharmacy|clinic|wellness|स्वास्थ्य/i,
};
const cities = [
  'Jaipur',
  'Delhi',
  'New Delhi',
  'Mumbai',
  'Navi Mumbai',
  'Pune',
  'Bengaluru',
  'Hyderabad',
  'Chennai',
  'Ahmedabad',
  'Kolkata',
  'Lucknow',
  'Indore',
  'Kota',
  'Surat',
  'Chandigarh',
  'Noida',
  'Gurugram',
  'Patna',
  'Bhopal',
  'Kochi',
  'Nagpur',
  'Kanpur',
  'Udaipur',
  'Jodhpur',
  'Agra',
  'Vadodara',
  'Ranchi',
  'Raipur',
  'Ludhiana',
  'Dehradun',
  'Faridabad',
  'Coimbatore',
  'Bhubaneswar',
].sort((a, b) => b.length - a.length);
const aliases: Record<string, string> = {
  jaipur: 'जयपुर',
  mumbai: 'मुंबई|मुम्बई',
  delhi: 'दिल्ली',
  pune: 'पुणे',
  kota: 'कोटा',
  bengaluru: 'bangalore|बेंगलुरु|बैंगलोर',
  gurugram: 'gurgaon|गुरुग्राम',
  hyderabad: 'हैदराबाद',
  chennai: 'चेन्नई',
  lucknow: 'लखनऊ',
  indore: 'इंदौर',
  noida: 'नोएडा',
  kolkata: 'कोलकाता',
  bhopal: 'भोपाल',
  ahmedabad: 'अहमदाबाद',
};
function knownCity(s: string) {
  return cities.find((name) =>
    new RegExp(
      '(?:^|[^\\p{L}\\p{M}])(?:' +
        (aliases[name.toLowerCase()] || name) +
        '|' +
        name +
        ')(?![\\p{L}\\p{M}])',
      'iu',
    ).test(s),
  );
}
function amount(s: string) {
  const clean = s.replace(/[०-९]/g, (x) => String(x.charCodeAt(0) - 2406)).replace(/(\d),(?=\d)/g, '$1');
  if (/[-−]\s*\d/.test(clean)) return;
  const hit = clean.match(
    /(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|l|crores?|cr|k|thousand|लाख|करोड़|करोड|हजार|हज़ार)(?![\p{L}\p{M}])/iu,
  );
  const unit = hit?.[2].toLowerCase() || '';
  const raw =
    hit?.[1] || clean.match(/(?:₹|rs\.?|inr|budget|बजट)\s*(\d{4,})/i)?.[1] || clean.match(/^\d{4,}$/)?.[0];
  if (!raw) return;
  const n = Number(raw) * (!unit ? 1 : /^(c|क)/.test(unit) ? 1e7 : /^(l|ल)/.test(unit) ? 1e5 : 1000);
  return money.safeParse(Math.round(n)).data;
}
const rupees = (value: number) => '₹' + value.toLocaleString('en-IN');
async function published(filters: Filters) {
  const where: Record<string, unknown> = {
    status: { $in: ['PUBLISHED', 'published'] },
    isDemo: { $ne: true },
    brandName: { $not: /^\s*(?:\[(?:QA|QA Test|Demo|Test)\]|(?:QA|Demo|Test)\b)/i },
  };
  if (filters.budget) where.totalInvestmentMin = { $gt: 0, $lte: filters.budget };
  if (filters.sector) where.industry = sectors[filters.sector];
  if (filters.city) {
    const name = filters.city.toLowerCase();
    const names = [name, ...(Object.hasOwn(aliases, name) ? aliases[name].split('|') : [])].map((s) =>
      s.replaceAll('.', '\\.'),
    );
    const pattern = new RegExp('^\\s*(?:' + names.join('|') + ')(?:\\s*,|\\s*$)', 'i');
    where.$or = ['targetLocations', 'expansionLocations', 'availableTerritories'].map((key) => ({
      [key]: pattern,
    }));
  }
  const rows = await FranchiseListing.find(where)
    .select('brandName industry totalInvestmentMin totalInvestmentMax')
    .sort({ totalInvestmentMin: 1, _id: 1 })
    .limit(4)
    .maxTimeMS(2500)
    .lean();
  return rows.map((r) => ({
    id: String(r._id),
    brand: r.brandName,
    industry: r.industry,
    min: r.totalInvestmentMin,
    max: r.totalInvestmentMax,
  }));
}

export async function advise(input: Input) {
  const q = input.message.normalize('NFC').toLowerCase();
  const lang =
    input.language ??
    (/[\u0900-\u097f]/.test(q)
      ? 'hi'
      : /\b(kaise|mujhe|mera|mere|chahiye|kya|mein|hai|karna|batao|dhundo|dikhao|lena|kitna|karo)\b/.test(q)
        ? 'mix'
        : 'en');
  const say = (...copy: Copy) => copy[lang === 'hi' ? 1 : lang === 'mix' ? 2 : 0];
  const base = { success: true, language: lang };
  if (
    !input.action &&
    !input.estimate &&
    /(?:otp|password|pin|ओटीपी|पासवर्ड).{0,10}\d{4,}|\b\d{10,}\b/.test(q)
  ) {
    return {
      ...base,
      kind: 'help',
      reply: say(
        'Please leave passwords, OTPs and account details out of the chat.',
        'कृपया पासवर्ड, OTP और खाते की जानकारी यहाँ न लिखें।',
        'Password, OTP aur account details yahan share na karein.',
      ),
    };
  }
  if (input.estimate) {
    const { investment, profit } = input.estimate;
    const rate = ((profit * 1200) / investment).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const months = profit > 0 ? Math.ceil(investment / profit) : null;
    const payback = months
      ? say(months + ' months', months + ' महीने', months + ' mahine')
      : say('No payback', 'लागत वसूल नहीं होगी', 'Cost recover nahi hogi');
    return {
      ...base,
      kind: 'estimate',
      link: '/calculator',
      reply: say(
        'Simple annual ROI ' +
          rate +
          '% · Payback — ' +
          payback +
          '. Assumes constant monthly net profit. Estimates only, no guaranteed return.',
        'सरल वार्षिक ROI ' +
          rate +
          '% · लागत वसूली — ' +
          payback +
          '। मासिक शुद्ध लाभ स्थिर माना है। यह अनुमान है, गारंटी नहीं।',
        'Simple annual ROI ' +
          rate +
          '% · Payback — ' +
          payback +
          '. Monthly net profit constant maana hai. Estimate hai, guarantee nahi.',
      ),
    };
  }
  if (
    input.action === 'roi' ||
    /\broi\b|payback|break[ -]?even|profit|return|मुनाफ|लाभ|रिटर्न|आरओआई/.test(q)
  )
    return {
      ...base,
      kind: 'roi',
      reply: say(
        'Enter your total investment and monthly profit after all expenses, in rupees.',
        'कुल निवेश और सभी खर्चों के बाद मासिक शुद्ध लाभ रुपये में भरें।',
        'Total investment aur sabhi expenses ke baad monthly profit rupees mein bharein.',
      ),
    };
  const topic = relevantTopic(q);
  const budget = amount(q);
  const sector = (Object.keys(sectors) as (keyof typeof sectors)[]).find((k) => sectors[k].test(q));
  const location = knownCity(q);
  if (topic && !input.action && !budget && !location && !sector)
    return { ...base, kind: 'faq', reply: say(...topic.answer), link: topic.link };
  const filters = { ...input.filters };
  const customCity = city.safeParse(input.message.trim());
  if (
    !input.action &&
    !location &&
    !budget &&
    !sector &&
    filters.budget &&
    !filters.city &&
    customCity.success &&
    !/^(hi|hello|help|hey)$/i.test(q)
  )
    filters.city = customCity.data;
  if (!input.action) {
    if (budget) filters.budget = budget;
    if (location) filters.city = location;
    if (sector) filters.sector = sector;
  }
  if (
    input.action === 'search' ||
    (filters.city && !input.filters?.city) ||
    budget ||
    location ||
    sector ||
    /franchis|match|budget|opportunit|फ्रेंचाइ|फ्रैंचाइ|बजट/.test(q)
  ) {
    if (filters.city) {
      const key = filters.city.toLowerCase();
      filters.city =
        Object.keys(aliases).find((name) => aliases[name].split('|').includes(key)) || filters.city;
    }
    if (!filters.city || !filters.budget)
      return {
        ...base,
        filters,
        kind: 'search',
        reply: say(
          'What city and maximum investment should I use? You can also choose a sector.',
          'कौन सा शहर और अधिकतम निवेश रखें? आप क्षेत्र भी चुन सकते हैं।',
          'Kis city mein aur kitne budget tak dekhna hai? Sector bhi chun sakte hain.',
        ),
      };
    const matches = await published(filters);
    const label = filters.city + ' · ' + rupees(filters.budget);
    const reply = matches.length
      ? say(
          'Published options starting within your budget. Confirm the full cost with the brand.',
          'इन प्रकाशित विकल्पों की शुरुआती लागत बजट में है। पूरी लागत ब्रांड से जाँचें।',
          'In published options ki starting cost budget mein hai. Full cost brand se confirm karein.',
        )
      : say(
          'No published listings match. Change the filters or contact a broker.',
          'कोई प्रकाशित लिस्टिंग नहीं मिली। फ़िल्टर बदलें या ब्रोकर से संपर्क करें।',
          'Koi published listing match nahi hui. Filters badlein ya broker se baat karein.',
        );
    return {
      ...base,
      kind: 'results',
      filters,
      matches,
      reply: label + '\n' + reply,
      link: matches.length ? '/compare' : '/contact',
    };
  }
  return {
    ...base,
    kind: 'help',
    reply: say(
      'Try a city and budget, for example “Food franchises in Jaipur under 15 lakh”. I can also help with ROI, registration, password resets and deal rooms.',
      'शहर और बजट बताएँ, जैसे “जयपुर में 15 लाख तक फूड फ्रैंचाइज़ी”। मैं ROI, पंजीकरण, पासवर्ड और डील रूम में भी मदद कर सकता हूँ।',
      'City aur budget batayein, jaise “Jaipur mein 15 lakh tak food franchise”. ROI, registration, password reset aur deal room ke baare mein bhi pooch sakte hain.',
    ),
  };
}
