const express = require('express');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const { extractEpub, rebuildEpub } = require('./services/epubService');
const { translateEpubContents } = require('./services/translateService');

const app = express();
const PORT = process.env.PORT || 3000;

// Store progress for jobs
const jobProgress = new Map();

// Multer setup for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, path.join(__dirname, '../uploads/'));
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + file.originalname);
    }
});

const fileFilter = (req, file, cb) => {
    if (file.mimetype === 'application/epub+zip' || file.originalname.toLowerCase().endsWith('.epub')) {
        cb(null, true);
    } else {
        cb(new Error('Only .epub files are allowed!'), false);
    }
};

const upload = multer({ 
    storage: storage,
    fileFilter: fileFilter 
});

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from the client directory
app.use(express.static(path.join(__dirname, '../client')));

// Basic routes
app.post('/upload', (req, res) => {
    const jobId = req.query.jobId;
    if (jobId) jobProgress.set(jobId, { status: 'Uploading', percent: 0 });

    upload.single('epubFile')(req, res, async function (err) {
        if (err) {
            if (jobId) jobProgress.set(jobId, { status: 'Error', percent: 0 });
            return res.status(400).json({ error: err.message });
        }
        if (!req.file) {
            if (jobId) jobProgress.set(jobId, { status: 'Error', percent: 0 });
            return res.status(400).json({ error: 'No file uploaded.' });
        }
        
        try {
            if (jobId) jobProgress.set(jobId, { status: 'Extracting', percent: 10 });
            const extractDir = await extractEpub(req.file.path);
            
            const targetLang = req.body.targetLang || 'en';
            
            if (jobId) jobProgress.set(jobId, { status: 'Translating', percent: 20 });
            await translateEpubContents(extractDir, targetLang, (completed, total) => {
                if (jobId) {
                    // Translation takes up 20% to 80% of the progress bar
                    const percent = 20 + Math.round((completed / total) * 60);
                    jobProgress.set(jobId, { status: 'Translating', percent });
                }
            });
            
            if (jobId) jobProgress.set(jobId, { status: 'Rebuilding', percent: 85 });
            const translatedFilename = `translated-${Date.now()}.epub`;
            const outputPath = path.join(__dirname, '../outputs', translatedFilename);
            await rebuildEpub(extractDir, outputPath);
            
            if (jobId) jobProgress.set(jobId, { status: 'Completed', percent: 100 });
            res.json({ 
                message: 'File uploaded and translated successfully', 
                downloadUrl: translatedFilename,
                filename: `translated_${req.file.originalname}`
            });
        } catch (processError) {
            console.error('Processing error:', processError);
            const errorMessage = processError.message || 'Error processing EPUB file.';
            if (jobId) jobProgress.set(jobId, { status: 'Error', percent: 0, error: errorMessage });
            
            if (!res.headersSent) {
                res.status(500).json({ error: errorMessage });
            }
        }
    });
});

app.get('/status/:jobId', (req, res) => {
    const job = jobProgress.get(req.params.jobId);
    if (!job) {
        return res.json({ status: 'Unknown', percent: 0 });
    }
    res.json(job);
});

app.get('/download/:filename', (req, res) => {
    const filename = req.params.filename;
    const filePath = path.join(__dirname, '../outputs', filename);
    
    if (!filePath.startsWith(path.join(__dirname, '../outputs'))) {
        return res.status(403).send('Forbidden');
    }
    
    if (fs.existsSync(filePath)) {
        res.download(filePath);
    } else {
        res.status(404).send('File not found');
    }
});

// Start the server
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
