import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { INITIAL_APPS } from './src/data/initialApps';
import { AppItem } from './src/types';

const app = express();
const PORT = 3000;

// Ensure uploads & data directories exist
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const DATA_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'apps.json');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Initialize persistent DB file if missing
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify(INITIAL_APPS, null, 2), 'utf-8');
}

// Helper to read apps DB
function getStoredApps(): AppItem[] {
  try {
    const data = fs.readFileSync(DB_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return INITIAL_APPS;
  }
}

// Helper to save apps DB
function saveStoredApps(apps: AppItem[]): void {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(apps, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save apps DB:', err);
  }
}

// Configure Multer storage
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname) || '';
    cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max upload
});

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve static uploaded files with proper MIME types for APK files
app.use('/uploads', express.static(UPLOADS_DIR, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment');
    }
  }
}));

// API Routes

// GET all apps
app.get('/api/apps', (_req: Request, res: Response) => {
  const apps = getStoredApps();
  res.json({ success: true, apps });
});

// Increment download count
app.post('/api/apps/:id/download', (req: Request, res: Response) => {
  const { id } = req.params;
  const apps = getStoredApps();
  const appItem = apps.find(a => a.id === id);
  if (appItem) {
    appItem.downloadsCount = (appItem.downloadsCount || 0) + 1;
    saveStoredApps(apps);
    return res.json({ success: true, downloadsCount: appItem.downloadsCount });
  }
  return res.status(404).json({ success: false, message: 'App not found' });
});

// Delete an app
app.delete('/api/apps/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  let apps = getStoredApps();
  const targetApp = apps.find(a => a.id === id);
  
  if (!targetApp) {
    return res.status(404).json({ success: false, message: 'App not found' });
  }

  // If local uploaded file, delete it
  if (targetApp.downloadUrl.startsWith('/uploads/')) {
    const filePath = path.join(process.cwd(), targetApp.downloadUrl);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  apps = apps.filter(a => a.id !== id);
  saveStoredApps(apps);
  return res.json({ success: true, message: 'App deleted successfully' });
});

// Upload a new app with files (APK, icon, screenshots)
app.post(
  '/api/apps/upload',
  upload.fields([
    { name: 'apkFile', maxCount: 1 },
    { name: 'iconFile', maxCount: 1 },
    { name: 'screenshotFiles', maxCount: 5 },
  ]),
  (req: Request, res: Response) => {
    try {
      const files = req.files as { [fieldname: string]: Express.Multer.File[] };
      const body = req.body;

      const apkFile = files?.apkFile?.[0];
      const iconFile = files?.iconFile?.[0];
      const screenshotFiles = files?.screenshotFiles || [];

      // Determine download URL
      let downloadUrl = body.downloadUrl || '';
      let size = body.size || '10.0 MB';
      let fileType = body.fileType || 'apk';

      if (apkFile) {
        downloadUrl = `/uploads/${apkFile.filename}`;
        const sizeInMb = (apkFile.size / (1024 * 1024)).toFixed(1);
        size = `${sizeInMb} MB`;
        const ext = path.extname(apkFile.originalname).toLowerCase().replace('.', '');
        fileType = (ext === 'apk' || ext === 'aab' || ext === 'zip') ? ext as any : 'apk';
      }

      let iconUrl = body.iconUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=200&auto=format&fit=crop&q=80';
      if (iconFile) {
        iconUrl = `/uploads/${iconFile.filename}`;
      }

      const screenshots: string[] = [];
      if (screenshotFiles.length > 0) {
        screenshotFiles.forEach(f => {
          screenshots.push(`/uploads/${f.filename}`);
        });
      } else {
        screenshots.push(iconUrl);
      }

      const newApp: AppItem = {
        id: 'app-' + Date.now(),
        title: body.title || 'تطبيق جديد',
        titleAr: body.titleAr || body.title || 'تطبيق جديد',
        packageName: body.packageName || `com.appvault.${Date.now()}`,
        developer: body.developer || 'مطور مستقل',
        category: body.category || 'tools',
        categoryAr: getCategoryAr(body.category),
        version: body.version || '1.0.0',
        size,
        iconUrl,
        screenshots,
        description: body.descriptionAr || 'تطبيق مخصص تمت إضافته بنجاح.',
        descriptionAr: body.descriptionAr || 'تطبيق مخصص تمت إضافته بنجاح إلى متجر التطبيقات.',
        shortDescriptionAr: body.shortDescriptionAr || 'تطبيق مخصص جاهز للتنزيل المباشر.',
        downloadUrl,
        fileType,
        rating: 5.0,
        downloadsCount: 1,
        minAndroidVersion: body.minAndroidVersion || 'Android 8.0+',
        createdAt: new Date().toISOString().split('T')[0],
        updatedAt: new Date().toISOString().split('T')[0],
        changelogAr: body.changelogAr || 'الإصدار الأول الأول المرفوع حديثاً.',
        tags: body.tags ? body.tags.split(',').map((t: string) => t.trim()) : ['جديد', 'تطبيقي'],
        isFeatured: body.isFeatured === 'true',
      };

      const apps = getStoredApps();
      apps.unshift(newApp); // prepend new app
      saveStoredApps(apps);

      return res.status(201).json({ success: true, app: newApp });
    } catch (err: any) {
      console.error('Upload error:', err);
      return res.status(500).json({ success: false, message: err?.message || 'Failed to upload app' });
    }
  }
);

// Demo download route for preloaded sample apps
app.get('/api/demo-download/:filename', (req: Request, res: Response) => {
  const { filename } = req.params;
  const dummyApkContent = Buffer.from(
    `PK\x03\x04Demo APK File for ${filename} - AppVault Store - Created: ${new Date().toISOString()}`
  );
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(dummyApkContent);
});

function getCategoryAr(category: string): string {
  const map: Record<string, string> = {
    games: 'ألعاب',
    productivity: 'إنتاجية',
    tools: 'أدوات',
    media: 'وسائط وترفيه',
    ai: 'ذكاء اصطناعي',
    web: 'تطبيق ويب',
  };
  return map[category] || 'أدوات';
}

// Start Server with Vite or Static
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AppStore Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
