<div dir="rtl" align="center">

<a href="https://github.com/SirBNL/jinx-harness">
  <img src="assets/hero-banner.svg" alt="Jinx Harness — موتور خودمیزبان Agent هوش مصنوعی برای تلگرام" width="100%" />
</a>

<br />

[![Release](https://img.shields.io/badge/release-v2.5.1-f59e0b?style=flat-square)](CHANGELOG.md)
[![Node](https://img.shields.io/badge/node-20%2B-10b981?style=flat-square)](package.json)
[![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

<p align="center">
  <a href="#امکانات-اصلی">امکانات</a> &nbsp;·&nbsp;
  <a href="#خودکاری-فعال-۲۴۷">خودکاری ۲۴/۷</a> &nbsp;·&nbsp;
  <a href="#معماری">معماری</a> &nbsp;·&nbsp;
  <a href="#تله-متری-و-مدیریت-کانتکست">تله‌متری و کانتکست</a> &nbsp;·&nbsp;
  <a href="#مدل-امنیتی">امنیت</a> &nbsp;·&nbsp;
  <a href="#فرمان-ها">فرمان‌ها</a> &nbsp;·&nbsp;
  <a href="#شروع-سریع">شروع سریع</a> &nbsp;·&nbsp;
  <a href="README.md">English</a>
</p>

</div>

<div dir="rtl">

**Jinx Harness** یک موتور خودمیزبان (Self-Hosted) برای اجرای Agentهای خودمختار ۲۴/۷ در تلگرام است که به‌صورت یک باندل مستقل Node.js (`dist/portable.cjs`) آماده شده. هر مدل سازگار با OpenAI، Anthropic، Gemini، OpenRouter یا مدل‌های محلی را به **۳۲ اسکیل مهندسی‌شده**، **نصب‌کننده رسمی اسکیل از گیت‌هاب**، **ورک‌اسپیس کدنویسی در سطح IDE** درون سندباکس QuickJS WebAssembly، **دیده‌بان‌ها و وب‌هوک‌های صفر-توکن**، **سرورهای MCP با OAuth 2.0**، **فشرده‌سازی هوشمند کانتکست** و **تله‌متری ساعتی توکن** متصل می‌کند — طوری که حتی روی هاست اشتراکی cPanel بدون Docker، Redis، Postgres یا `npm install` به‌سادگی اجرا می‌شود.

## نسخه ۲٫۵٫۱ روی هاست اشتراکی

برای «سلام» در یک گفت‌وگوی خصوصی تازه، اندازهٔ درخواست مدل از **۹۹٬۵۰۲ به ۴٬۴۷۰ بایت** رسید. مسیر سبک برای احوال‌پرسی‌های مشخص فارسی و انگلیسی فعاله. فایل، تصویر، درخواست مبهم و ادامهٔ کار به مسیر کامل می‌رن.

![کاهش ۹۵٫۵ درصدی حجم درخواست احوال‌پرسی در آزمون محلی](assets/shared-performance.svg)

| عملیات محلی | ۲٫۵٫۰ | ۲٫۵٫۱ | بهبود سرعت |
|---|---:|---:|---:|
| تشخیص ۱۰۰ پیام تکراری در صف ۵۰۰تایی | ۱۵۶٫۲۵ ms | ۱٫۲۸ ms | ۱۲۲× |
| ۱۰ هزار خواندن یک کلید ثابت از SQLite | ۱۰۶٫۵۸ ms | ۳۳٫۳۰ ms | ۳٫۲× |
| ۵۰۰ برآورد توکن با ۹۱ ابزار ثابت | ۳۶۶٫۴۹ ms | ۱٫۴۷ ms | ۲۴۹× |

زمان‌ها میانهٔ پنج اجرا روی Node.js 24 هستن. آزمون حجم درخواست از API شبیه‌سازی‌شده استفاده کرده. سرعت پاسخ مدل واقعی اندازه‌گیری نشده.

[دانلود بستهٔ آماده](https://github.com/SirBNL/jinx-harness/releases/tag/v2.5.1) · [روش آزمایش و راهنمای ارتقا](docs/SHARED-FA.md)

---

## امکانات اصلی

- **۳۲ اسکیل مهندسی‌شده + نصب رسمی از گیت‌هاب** — شامل ۳۲ پلی‌بوک تخصصی (معماری چندفایلی، ریفکتورینگ، طراحی دیتابیس و SQL، مهندسی فرانت‌اند، دیباگ، تست‌نویسی، کُدریویو، امنیت، تحقیق، نگارش فارسی و ویجت‌های تلگرام) با جست‌وجوی هوشمند مترادف‌محور. کافی است آدرس هر اسکیل گیت‌هاب (`github.com/owner/repo` یا مسیر مستقیم `SKILL.md`) را در چت یا با `/skills install` بدهید تا به‌صورت رسمی نصب، ممیزی امنیتی و با فایل‌های مرجع (`references/`) ذخیره و به‌روزرسانی شود.
- **موتور کدنویسی در سطح IDE (QuickJS WASM)** — ورک‌اسپیس چندفایلی ماندگار با خواندن خط‌به‌خط و بازه‌ای (`read_files`)، ایندکس نمادهای پروژه (`project_symbols`)، تحلیلگر ایستای سینتکس/ایمپورت/چرخه وابستگی و اسرار (`check_syntax`)، اسنپ‌شات و دیف و بازگردانی (`project_snapshot`، `project_diff`، `project_rollback`) و رانر تست پیشرفته (`describe`/`it`/`beforeEach`، `deepEqual` ساختاری و شیم‌های `node:path` و `node:url`).
- **موتور خودکاری فعال ۲۴/۷** — سنسورهای قطعی و بدون مصرف توکن (`url`، `rss`، `json`، `uptime`) و وب‌هوک‌های ورودی (`POST /hooks/:id`) در پس‌زمینه کار می‌کنند و مدل فقط هنگام وقوع تغییر واقعی بیدار می‌شود. شامل مأموریت‌های بلندمدت، ساعات سکوت، گزارش روزانه (Digest)، مدار شکن (Circuit Breaker) و سقف بودجه توکن پس‌زمینه.
- **اجرای پرتابل بدون بیلد** — تمام سیستم در یک فایل CJS مستقل همراه با SQLite در حالت WAL و پاک‌سازی خودکار ۹۰روزه بسته‌بندی شده و با یک Cron Job ساده در cPanel روی اندپوینت `/internal/heartbeat` حتی پس از خوابیدن پردازش Passenger زنده می‌ماند.
- **تشخیص خودکار کانتکست و فشرده‌سازی ۳مرحله‌ای** — ظرفیت واقعی مدل را در ۵ لایه تشخیص می‌دهد و تاریخچه مکالمات طولانی را تدریجی فشرده می‌کند، بدون اینکه یادداشت‌های `/pin` یا جفت‌های فراخوانی ابزار آسیب ببینند.
- **تله‌متری ساعتی توکن به تفکیک کاربر** — توکن‌های ورودی، خروجی، Prompt Cache و Reasoning هر کاربر را ساعت‌به‌ساعت در SQLite ثبت می‌کند؛ نمودار ۲۴ساعته و برآورد هزینه را در تلگرام (`/tokens`) و از طریق API ادمین (`/admin/api/tokens`) ارائه می‌دهد و از سقف مصرف ۲۴ساعته پشتیبانی می‌کند.
- **کلاینت MCP + OAuth 2.0 (PKCE و DCR)** — اتصال پویا به سرورهای خارجی Model Context Protocol با `mcp_connect`، پشتیبانی از PKCE، ثبت‌نام خودکار کلاینت، رفرش توکن و تأیید دکمه‌ای داخل تلگرام.
- **امنیت Fail-Closed** — مالکیت کانال را زنده بررسی می‌کند، اسکیل‌های خارجی گیت‌هاب را علیه Prompt Injection و سرقت کلید ممیزی می‌کند، از SSRF جلوگیری می‌کند و اسرار را خودکار از لاگ‌ها حذف می‌کند.

---

## خودکاری فعال ۲۴/۷

اکثر بات‌های خودمیزبان تلگرام تا وقتی پیامی نفرستی منفعل‌اند — یا با فراخوانی مداوم مدل، توکن زیادی هدر می‌دهند. Jinx Harness عملیات ۲۴/۷ را به دو لایه جدا تقسیم می‌کند: **لایه ادراک بدون مصرف توکن** و **لایه استدلال هنگام نیاز**:

| بخش | عملکرد | مصرف توکن |
| :--- | :--- | :---: |
| **دیده‌بان‌های صفر-توکن** (`/watch`) | پایش صفحات وب (مقایسه هش متن نرمال‌شده)، فیدهای RSS/Atom، APIهای JSON (ارزیاب شرط بدون `eval` با تریگر لبه‌ای) و وضعیت آپتایم | **۰ توکن** در حالت بدون تغییر |
| **وب‌هوک‌های ورودی** (`POST /hooks/:id`) | دریافت رویداد لحظه‌ای از GitHub، Stripe، UptimeRobot یا اسکریپت‌های سفارشی با امضای HMAC-SHA256 یا توکن Bearer و فیلتر شرطی | **۰ توکن** در صورت رد فیلتر |
| **مأموریت‌های بلندمدت** (`/mission`) | اهداف چندروزه با حافظه کاری ماندگار (`state_json`) میان بیدارشدن‌ها، محدودیت اجرای روزانه و سرکوب سکوت (`[[SILENT]]`) هنگام نبود خبر مهم | محدود به سقف مأموریت |
| **بهداشت سیگنال** (`/quiet` و `/digest`) | حذف هشدارهای تکراری با هش محتوا، ساعات سکوت بر اساس منطقه زمانی (حتی بازه‌های عبوری از نیمه‌شب مثل `23:00-07:30`)، عبور موارد فوری و گزارش یکپارچه روزانه | بهینه و دسته‌ای |
| **بقاء روی هاست اشتراکی و کنترل هزینه** | قفل اتمیک در SQLite، محدودیت ۱۴ ثانیه‌ای هر تیک، مدار شکن با تاخیر نمایی و توقف خودکار پس از ۵ خطا، به‌همراه سقف مستقل ۲۴ساعته توکن پس‌زمینه (`JINX_BG_DAILY_TOKEN_CAP`) با هشدار مستقیم بدون توکن | سقف سخت‌گیرانه |

---

## معماری

هسته زیرساخت (`src/core/*`) به‌طور کامل از موتور استدلال و ادراک خودمختار (`src/lib/*`)، پل MCP (`src/mcp/*`) و گاردهای امنیتی (`src/security/*`) جدا شده است. هر پیام ورودی، وب‌هوک یا پالس ضربان قلب پیش از اجرا از اعتبارسنجی تنظیمات، کنترل دسترسی/بودجه و لایه سانسور اسرار عبور می‌کند.

</div>

<div align="center">
  <img src="assets/architecture-flow.svg" alt="معماری سیستم و جریان درخواست در Jinx Harness" width="100%" />
</div>

<div dir="rtl">

<details>
<summary><strong>ساختار ماژول‌ها و مستندات فنی</strong></summary>

<div dir="ltr">

```text
src/
├── core/
│   ├── config.js            # Typed environment schema, defaults & boot validation
│   ├── errors.js            # Structured error taxonomy + automatic secret scrubbing
│   ├── access.js            # Allowlist, RBAC, maintenance gate & 24h token caps
│   └── command-registry.js  # Declarative slash-command router & /help generator
├── lib/
│   ├── autonomous.js        # 24/7 watchers, webhooks, missions, quiet hours, circuit breaker
│   ├── model-context.js     # 5-tier model context window resolver
│   ├── compact.js           # 3-stage progressive compactor + extractive fallback
│   ├── tokens.js            # Hourly per-user SQLite telemetry, sparklines & cost
│   ├── power-commands.js    # /mode, /export, /undo, /pin, /pins, /doctor
│   └── log.js               # Secret-safe structured logger
├── skills/
│   ├── github.js            # Official GitHub skill resolver, companion fetcher & updater
│   ├── types.js             # YAML frontmatter parser & static skill security auditor
│   └── library/             # 32 engineered domain playbooks (EN/FA synonym-indexed)
├── mcp/                     # MCP JSON-RPC client, OAuth 2.0 PKCE + DCR, approval gate
├── security/
│   └── jinx-sec.js          # Fail-closed channel ownership ACL & sensitive tool guards
└── tools/                   # 80+ native tools, IDE coding workspace, QuickJS WASM sandbox
```

</div>

مستندات کامل طراحی سیستم و مدل تهدید: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

</details>

---

## تله‌متری و مدیریت کانتکست

مصرف توکن هر کاربر به‌صورت ساعتی در SQLite WAL تجمیع می‌شود و سهم کش، توکن‌های استدلالی و اجراهای خودمختار پس‌زمینه را جداگانه محاسبه می‌کند. ادمین‌ها می‌توانند گزارش کلی همه کاربران را با `/tokens all` یا جزئیات یک کاربر را با `/tokens <uid>` ببینند و با `JINX_DAILY_TOKEN_LIMIT` و `JINX_BG_DAILY_TOKEN_CAP` سقف مصرف ۲۴ساعته تعریف کنند.

</div>

<div align="center">
  <img src="assets/token-telemetry.svg" alt="نمودار ساعتی تله‌متری توکن و پیش‌نمایش کارت تلگرام" width="100%" />
</div>

<div dir="rtl">

وقتی مکالمه به سقف کانتکست مدل نزدیک می‌شود، موتور فشرده‌سازی به‌صورت مرحله‌ای وارد عمل می‌شود: ابتدا خروجی‌های قدیمی ابزارها را هرس می‌کند (`72%`)، در فشار بالاتر خلاصه ساخت‌یافته با فال‌بک استخراجی می‌سازد (`82%`) و تنها در حالت بحرانی از پنجره لغزان اضطراری استفاده می‌کند (`90%`). نکات پین‌شده با `/pin` در تمام مراحل محفوظ می‌مانند.

</div>

<div align="center">
  <img src="assets/compaction-pipeline.svg" alt="فشرده‌سازی هوشمند ۳مرحله‌ای و تشخیص ۵لایه کانتکست" width="100%" />
</div>

<div dir="rtl">

---

## مدل امنیتی

- **احراز مالکیت کانال (`src/security/jinx-sec.js`):** پیش از هر عملیات ارسال به کانال، مالکیت واقعی درخواست‌کننده به‌صورت زنده بررسی می‌شود؛ دسترسی ادمین بات به‌تنهایی اجازه ارسال به کانال دیگران را نمی‌دهد.
- **مقاوم‌سازی لایه ۲۴/۷ (`src/lib/autonomous.js` و `portable/runtime.mjs`):** دیده‌بان‌ها آدرس‌های داخلی و SSRF را مسدود کرده و شرط‌های JSON را بدون `eval` و با محافظت در برابر دستکاری prototype ارزیابی می‌کنند؛ وب‌هوک‌ها امضای HMAC-SHA256 یا توکن Bearer را با سقف پیلود ۱۲۸ کیلوبایت بررسی می‌کنند و `/internal/heartbeat` از توکن مشتق‌شده جداگانه استفاده می‌کند تا `WEBHOOK_SECRET` در لاگ کران cPanel لو نرود.
- **سانسور خودکار اسرار (`src/core/errors.js` و `src/lib/log.js`):** توکن بات تلگرام، کلیدهای `sk-*`، توکن‌های Bearer JWT و پارامترهای حساس قبل از ذخیره در لاگ، دیتابیس یا اعلان‌های خطا حذف می‌شوند.
- **تأیید انسانی برای OAuth:** اتصال پویا به سرورهای MCP پیش از تبادل توکن یا ثبت ابزارهای جدید منتظر تأیید دکمه‌ای کاربر در تلگرام می‌ماند.
- **ایزوله‌سازی با WebAssembly:** کدهای جاوااسکریپت تولیدشده توسط مدل به‌جای `eval` مستقیم، درون ماشین مجازی QuickJS WASM با محدودیت حافظه و زمان اجرا می‌شوند.

---

## فرمان‌ها

| فرمان | سطح دسترسی | کاربرد |
| :--- | :---: | :--- |
| `/skills [install <github-url> \| update <id> \| info <id> \| remove <id>]` | کاربر / ادمین | مرور ۳۲ اسکیل مهندسی‌شده، مشاهده مرجع‌ها یا نصب و آپدیت رسمی اسکیل از گیت‌هاب |
| `/watch [list \| url \| rss \| json \| uptime \| webhook]` | کاربر | ساخت، توقف، ادامه یا حذف دیده‌بان‌های ۲۴/۷ و وب‌هوک‌های ورودی |
| `/mission [list \| add \| stop]` | کاربر | مدیریت مأموریت‌های خودمختار بلندمدت با حافظه کاری ماندگار |
| `/quiet [HH:MM-HH:MM \| off \| cap <N>]` | کاربر | تنظیم ساعات سکوت بر اساس منطقه زمانی و سقف بودجه توکن پس‌زمینه |
| `/digest [now \| time HH:MM]` | کاربر | ارسال فوری صف اعلان‌های غیرفوری یا زمان‌بندی گزارش روزانه |
| `/heartbeat` | ادمین | مشاهده وضعیت زنده موتور ۲۴/۷ و دریافت دستور یک‌خطی Cron Job برای cPanel |
| `/tokens [all \| <uid>]` | کاربر / ادمین | نمودار ۲۴ساعته، ساعت پیک، تفکیک کش/استدلال، برآورد هزینه و گیج کانتکست |
| `/compact [status \| now]` | کاربر | بررسی فشار فعلی کانتکست یا اجرای دستی فشرده‌سازی مرحله‌ای |
| `/mode [concise \| deep \| coder \| tutor \| exec] [lang]` | کاربر | تنظیم سبک پاسخ‌دهی و زبان خروجی برای هر چت |
| `/pin <note>` و `/pins` | کاربر | پین کردن نکات دائمی مقاوم در برابر فشرده‌سازی |
| `/undo` | کاربر | بازگشت تمیز یک نوبت به عقب در تاریخچه چت |
| `/export [md \| html \| json]` | کاربر | خروجی گرفتن از مکالمه به‌صورت فایل قابل دانلود در تلگرام |
| `/model [name]` | کاربر | تعویض مدل در میانه چت با تشخیص خودکار ظرفیت کانتکست جدید |
| `/doctor` | ادمین | بررسی زنده ۶گانه سلامت سیستم (SQLite WAL، اتصال مدل، کش، دیسک، MCP و ACL) |

---

## شروع سریع

### هاست اشتراکی (cPanel — بدون SSH)

1. فایل ZIP پروژه را در پوشه دلخواه cPanel آپلود و Extract کن.
2. در بخش **Setup Node.js App** (نسخه Node 20+) فایل شروع را روی `dist/portable.cjs` بگذار.
3. آدرس دامنه را در مرورگر باز کن تا ویزارد نصب توکن بات تلگرام، کلید API و وب‌هوک را تنظیم کند.
4. *(برای خودکاری واقعی ۲۴/۷)* دستور `/heartbeat` را به بات بفرست و دستور یک‌خطی `curl` آماده‌شده را در **cPanel → Cron Jobs** (هر ۱ یا ۲ دقیقه) قرار بده تا حتی پس از خوابیدن Passenger، موتور ۲۴/۷ بدون وقفه اجرا شود.

### سرور شخصی (VPS / Local)

<div dir="ltr">

```bash
git clone https://github.com/SirBNL/jinx-harness.git
cd jinx-harness
cp .env.example .env
# Set TELEGRAM_BOT_TOKEN, LLM_API_KEY, LLM_MODEL, ALLOWED_USERS
node dist/portable.cjs
```

</div>

<details>
<summary><strong>متغیرهای محیطی، بیلد و اجرای تست‌ها</strong></summary>

| متغیر | پیش‌فرض | کاربرد |
| :--- | :--- | :--- |
| `TELEGRAM_BOT_TOKEN` | *(ویزارد نصب)* | توکن بات از `@BotFather` |
| `LLM_API_KEY` / `LLM_BASE_URL` | OpenAI / OpenRouter | هر اندپوینت سازگار با OpenAI، Anthropic، Gemini یا Ollama |
| `ALLOWED_USERS` / `ADMIN_USERS` | فقط مالک | شناسه عددی کاربران مجاز تلگرام (با کاما جدا شده) |
| `JINX_DAILY_TOKEN_LIMIT` | `0` *(نامحدود)* | سقف مصرف توکن ۲۴ساعته تعاملی برای هر کاربر |
| `JINX_BG_DAILY_TOKEN_CAP` | `150000` | سقف مستقل ۲۴ساعته مصرف توکن برای کارهای خودکار پس‌زمینه |
| `JINX_HEARTBEAT_TOKEN` | *(تولید خودکار)* | توکن دلخواه اختیاری برای پالس `/internal/heartbeat` |
| `JINX_LOG_RETENTION_DAYS` | `90` | دوره نگهداری خودکار لاگ و تله‌متری در SQLite |
| `JINX_CONTEXT_WINDOW` | *(تشخیص خودکار)* | مقدار دستی اختیاری برای ظرفیت کانتکست مدل |

<div dir="ltr">

```bash
# بازسازی dist/portable.cjs پس از تغییر در src/
npm install
npm run build

# اجرای مجموعه تست‌های واحد، امنیتی، ۲۴/۷ و سرتاسری
node test/run-all.cjs
```

</div>

</details>

---

<p align="center">
  <a href="docs/ARCHITECTURE.md">معماری</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">تغییرات</a> &nbsp;·&nbsp;
  <a href="LICENSE">لایسنس MIT</a> &nbsp;·&nbsp;
  <a href="README.md">English</a>
</p>

</div>
