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

若要使用課表圖片辨識，請在服務的 Environment 設定有效的 GEMINI_API_KEY（僅在後端使用，不要提交至 GitHub）。未設定時可用文字匯入。公開網站的 Gemini 使用量由金鑰持有人承擔。

## 行為
- 開啟時先取得官方學期清單，預設最新的一般學期。
- 每次查詢後自動分批讀取所有結果的課綱摘要。
- 確認匯入後，課程同步加入預排課表；尚未比對官方資料者不會推測學分或教師。
