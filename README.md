# NYCU 課程篩選器

**[立即使用 NYCU 課程篩選器（免費、免登入）](https://nycu-syllabus.onrender.com/)**

正式網址：https://nycu-syllabus.onrender.com/

React + Express 網站。後端負責代理 NYCU 官方課程資料，因此不能只把 Vite 的靜態檔案放到 GitHub Pages。

## 本機
```sh
npm install
npm run dev
npm test
```

## 公開網站（Render）
使用 [Render Blueprint](https://render.com/deploy?repo=https://github.com/HaitaiSean0713/NYCU_Syllabus) 部署此儲存庫的 main 分支，選擇免費方案。部署完成後，Render 提供可直接開啟的 HTTPS 網址。免費實例閒置時可能需要等待喚醒。

課表圖片辨識採用免費開源 Tesseract.js，在瀏覽器內執行繁體中文及英文 OCR。無需 API Key、登入或付費；首次使用需下載語言模型。也可直接貼上官方確認課表文字、課號或時間代碼，核對後加入預排課表。

## 行為
- 開啟時先取得官方學期清單，預設最新的一般學期。
- 每次查詢後自動分批讀取所有結果的課綱摘要。
- 確認匯入後，課程同步加入預排課表；尚未比對官方資料者不會推測學分或教師。

官方週課表的英文星期／節次格線會先由程式定位，再逐格 OCR、合併重複課程，並保留原圖已排時段。辨識不完整時可編輯課名或輸入課號補正。
