<h1 align="center">
  <img src="assets/logo.svg" width="64" height="64" alt=""><br>
  Jinx Harness
</h1>

<p dir="rtl" align="center">جینکس روی هاست شما اجرا می‌شود. در تلگرام گزارش‌ها را خلاصه کنید، یادآور بسازید و کد بنویسید.</p>

<p dir="rtl" align="center">
  <a href="https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip"><strong>دانلود بستهٔ نصب</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/SirBNL/jinx-harness/releases/tag/v2.7.0">تغییرات نسخه</a> &nbsp;·&nbsp;
  <a href="README.md" lang="en">English</a>
</p>

<div dir="rtl">

## اولین پیام به ربات

| فرمان | نمونهٔ درخواست در گفت‌وگوی خصوصی |
| --- | --- |
| <code dir="ltr">/work</code> | صورت‌جلسه را بفرستید و بپرسید «هر نفر تا آخر هفته باید چه کاری انجام بدهد؟» |
| <code dir="ltr">/coder</code> | «برای فروشگاه یک تابع تخفیف با جاوااسکریپت بنویس. تخفیف‌های صفر، صد و بیشتر از صد درصد را هم تست کن.» |

در حالت کدنویسی، دکمهٔ **تست** آزمون‌های CommonJS را در QuickJS اجرا می‌کند. با **تغییرات این نوبت** ویرایش‌ها را ببینید و با **ZIP** پروژه را دانلود کنید.

با <code dir="ltr">/spaces</code> محیط و با <code dir="ltr">/chats</code> گفت‌وگو را عوض کنید. گفت‌وگوهای یک پروژه فایل‌های مشترک و تاریخچهٔ جدا دارند. با <code dir="ltr">/effort</code> سقف گام‌های هر پاسخ را تعیین کنید.

## شروع سریع

توکن ربات را از <a dir="ltr" href="https://t.me/BotFather">@BotFather</a> بگیرید. شناسهٔ عددی تلگرام خودتان، کلید و نشانی API و نام مدل را آماده کنید. [مدلی انتخاب کنید](docs/PROVIDERS.md) که با OpenAI سازگار باشد و از فراخوانی ابزار پشتیبانی کند.

### هاست اشتراکی با cPanel

1. [بستهٔ آماده](https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip) را در پوشه‌ای خارج از دسترس عمومی وب استخراج کنید.
2. در **Setup Node.js App** نسخهٔ **Node.js 24** را انتخاب کنید. فایل شروع را `app.js` بگذارید و برنامه را اجرا کنید.
3. نشانی برنامه را با HTTPS باز کنید. کلید یک‌بارمصرف را از فایل `portable/data/setup-key.txt` بردارید و فرم نصب را تکمیل کنید.

اگر هاست برنامهٔ غیرفعال را متوقف می‌کند، برای یادآورها و کارهای پس‌زمینه [کرون را تنظیم کنید](docs/SHARED-FA.md#کرون).

### روی کامپیوتر با Node.js 24

</div>

```sh
git clone https://github.com/SirBNL/jinx-harness.git
cd jinx-harness
node app.js
```

<div dir="rtl">

نشانی نصب را از خروجی ترمینال باز کنید. کلید نصب در فایل `portable/data/setup-key.txt` است.

## کار روی پروژهٔ موجود

ابتدا اطلاعات محرمانه را از پروژه حذف کنید. در حالت کدنویسی <code dir="ltr">/import</code> را بفرستید و فایل ZIP را بارگذاری کنید. محتوای فایل‌ها ممکن است برای سرویس مدل ارسال شود.

- **بررسی پیش از ویرایش** — ابتدا <code dir="ltr">/plan</code> را بفرستید، سپس تغییر را توضیح دهید. طرح را بخوانید و برای اجرای آن **پیاده‌سازی همین طرح** را بزنید.
- **[اجرای طولانی](docs/PROJECT-RUNS-FA.md)** — با <code dir="ltr">/run</code> هدف را بنویسید و سقف مصرف توکن را تأیید کنید. جینکس هر مرحله را ذخیره می‌کند و پس از راه‌اندازی مجدد می‌تواند از همان‌جا ادامه دهد.

[راهنمای ربات](docs/STUDIO-FA.md) · [ارتقا](docs/SHARED-FA.md#ارتقا) · [اتصال ابزارها](docs/MCP.md) · [امنیت](SECURITY.md) · [مجوز MIT](LICENSE)

</div>
