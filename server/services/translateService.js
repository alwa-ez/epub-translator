const fs = require('fs').promises;
const path = require('path');
const cheerio = require('cheerio');
const translate = require('google-translate-api-x');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// In-memory cache to store translated strings and drastically reduce API calls
const translationCache = new Map();

// Reusable async queue to limit concurrency
class AsyncQueue {
    constructor(concurrency = 1, delayMs = 0) {
        this.concurrency = concurrency;
        this.delayMs = delayMs;
        this.queue = [];
        this.active = 0;
    }

    add(task) {
        return new Promise((resolve, reject) => {
            this.queue.push({ task, resolve, reject });
            this.processNext();
        });
    }

    async processNext() {
        if (this.active >= this.concurrency || this.queue.length === 0) return;
        
        this.active++;
        const { task, resolve, reject } = this.queue.shift();
        
        try {
            const result = await task();
            resolve(result);
        } catch (err) {
            reject(err);
        } finally {
            if (this.delayMs > 0) {
                await sleep(this.delayMs);
            }
            this.active--;
            this.processNext();
        }
    }
}

// Global API queue: 2 concurrent requests, 1000ms delay to balance speed and safety against rate limits
const apiQueue = new AsyncQueue(2, 1000);

// File processing queue: Process up to 5 HTML files in parallel
const fileQueue = new AsyncQueue(5, 0);

async function translateWithRetry(chunk, targetLang, retries = 3) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const res = await translate(chunk, { to: targetLang });
            return Array.isArray(res) ? res.map(r => r.text) : [res.text];
        } catch (error) {
            if (attempt === retries) {
                throw new Error(`Translation API failed after ${retries} attempts: ${error.message}`);
            }
            console.warn(`Translation API error (attempt ${attempt}/${retries}). Retrying in ${attempt * 2}s...`);
            await sleep(attempt * 2000); // Exponential backoff (2s, 4s...)
        }
    }
}

/**
 * Translates only the text nodes of an HTML/XHTML document.
 */
async function translateHtml(html, targetLang = 'en') {
    const $ = cheerio.load(html, { 
        xmlMode: true, // Preserve XML/XHTML structure
        decodeEntities: false 
    });

    const textNodes = [];

    // Recursively find text nodes that contain actual visible characters (skipping whitespace-only)
    function findTextNodes(node) {
        if (node.type === 'text') {
            if (node.data && /\S/.test(node.data)) { // \S matches any non-whitespace character
                textNodes.push(node);
            }
        } else if (node.type === 'tag' || node.type === 'root') {
            // Skip script and style tags
            if (node.name === 'script' || node.name === 'style') return;
            if (node.children) {
                for (const child of node.children) {
                    findTextNodes(child);
                }
            }
        }
    }

    findTextNodes($.root()[0]);

    if (textNodes.length === 0) return $.html();

    // Extract raw text, trim it, and get unique strings across the file
    const textsToTranslate = textNodes.map(node => node.data.trim());
    const uniqueTexts = [...new Set(textsToTranslate)];
    
    // Filter texts that are not yet in the cache
    const missingTexts = uniqueTexts.filter(text => !translationCache.has(text));

    try {
        if (missingTexts.length > 0) {
            const chunkSize = 50; // Batch translation
            const promises = [];
            const chunkList = [];
            
            for (let i = 0; i < missingTexts.length; i += chunkSize) {
                const chunk = missingTexts.slice(i, i + chunkSize);
                chunkList.push(chunk);
                // Queue the translation task
                promises.push(apiQueue.add(() => translateWithRetry(chunk, targetLang)));
            }
            
            // Wait for all queued translation tasks to finish for missing strings
            const results = await Promise.all(promises);
            
            for (let k = 0; k < results.length; k++) {
                const translations = results[k];
                const chunk = chunkList[k];
                
                for (let j = 0; j < chunk.length; j++) {
                    // Save to global cache
                    translationCache.set(chunk[j], translations[j]);
                }
            }
        }
        
        // Apply translations from cache back to the HTML nodes
        for (let i = 0; i < textNodes.length; i++) {
            const originalNode = textNodes[i];
            const originalText = originalNode.data;
            const trimmedOriginal = originalText.trim();
            const translatedText = translationCache.get(trimmedOriginal);

            if (translatedText) {
                // Replace only the trimmed text portion, keeping leading/trailing whitespace intact
                originalNode.data = originalText.replace(trimmedOriginal, translatedText);
            }
        }
    } catch (error) {
        console.error('Failed to translate HTML document fully:', error);
        throw error;
    }

    return $.html();
}

/**
 * Scans a directory for .html and .xhtml files and translates them in place.
 */
async function translateEpubContents(extractDir, targetLang = 'en', onProgress) {
    // Read all files in the directory recursively
    async function getFiles(dir) {
        const dirents = await fs.readdir(dir, { withFileTypes: true });
        const files = await Promise.all(dirents.map((dirent) => {
            const res = path.resolve(dir, dirent.name);
            return dirent.isDirectory() ? getFiles(res) : res;
        }));
        return Array.prototype.concat(...files);
    }

    const allFiles = await getFiles(extractDir);
    
    // Filter only html/xhtml files
    const htmlFiles = allFiles.filter(file => {
        const ext = path.extname(file).toLowerCase();
        return ext === '.html' || ext === '.xhtml';
    });

    let completed = 0;

    // Process files in parallel up to the fileQueue limit (5 concurrent files)
    const filePromises = htmlFiles.map(file => {
        return fileQueue.add(async () => {
            console.log(`Translating: ${file}`);
            try {
                const content = await fs.readFile(file, 'utf8');
                const translatedContent = await translateHtml(content, targetLang);
                await fs.writeFile(file, translatedContent, 'utf8');
            } catch (err) {
                console.error(`Failed to translate file ${file}:`, err);
                throw new Error(`Failed to translate file ${path.basename(file)}: ${err.message}`);
            }
            
            completed++;
            if (onProgress) {
                onProgress(completed, htmlFiles.length);
            }
        });
    });

    await Promise.all(filePromises);
}

module.exports = {
    translateHtml,
    translateEpubContents
};
