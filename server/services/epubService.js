const fs = require('fs').promises;
const path = require('path');
const JSZip = require('jszip');

/**
 * Extracts an EPUB file into a temporary output folder while maintaining its structure.
 * 
 * @param {string} filePath - The path to the uploaded .epub file
 * @returns {Promise<string>} - The path to the folder where the EPUB was extracted
 */
async function extractEpub(filePath) {
    try {
        // Read the epub zip file into a buffer
        const fileData = await fs.readFile(filePath);
        
        let zip;
        try {
            zip = await JSZip.loadAsync(fileData);
        } catch (zipErr) {
            throw new Error('Invalid EPUB file format. Could not parse archive.');
        }

        // Create a unique output directory based on timestamp
        const timestamp = Date.now();
        const baseName = path.basename(filePath, '.epub');
        const extractDir = path.join(__dirname, '../../outputs', `${baseName}_${timestamp}`);
        
        await fs.mkdir(extractDir, { recursive: true });

        const files = Object.keys(zip.files);

        // Iterate through each file in the zip
        for (const filename of files) {
            const zipObject = zip.files[filename];

            const fullPath = path.join(extractDir, filename);
            
            // Normalize path to prevent zip slip vulnerability
            if (!fullPath.startsWith(extractDir)) {
                console.warn(`Skipping potentially unsafe path: ${filename}`);
                continue;
            }

            if (zipObject.dir) {
                // If it's a directory, ensure it exists
                await fs.mkdir(fullPath, { recursive: true });
            } else {
                // If it's a file, make sure its parent directory exists first
                await fs.mkdir(path.dirname(fullPath), { recursive: true });

                // Read file content as a nodebuffer to preserve binary data (e.g. images)
                const contentBuffer = await zipObject.async('nodebuffer');
                await fs.writeFile(fullPath, contentBuffer);
            }
        }

        console.log(`Successfully extracted EPUB to: ${extractDir}`);
        return extractDir;

    } catch (error) {
        console.error('Error extracting EPUB:', error);
        throw error;
    }
}

/**
 * Rebuilds an EPUB file from a folder, ensuring correct compression.
 * 
 * @param {string} folderPath - The path to the extracted EPUB directory
 * @param {string} outputPath - The path where the rebuilt EPUB should be saved
 * @returns {Promise<string>} - The path to the rebuilt EPUB file
 */
async function rebuildEpub(folderPath, outputPath) {
    try {
        const zip = new JSZip();

        // Helper to read directory recursively and add to JSZip
        async function addDirectoryToZip(dirPath, zipFolder) {
            const items = await fs.readdir(dirPath, { withFileTypes: true });
            
            for (const item of items) {
                const fullPath = path.join(dirPath, item.name);
                
                if (item.isDirectory()) {
                    const subFolder = zipFolder.folder(item.name);
                    await addDirectoryToZip(fullPath, subFolder);
                } else {
                    const content = await fs.readFile(fullPath);
                    // EPUB specification requires mimetype to be strictly uncompressed
                    if (item.name === 'mimetype' && dirPath === folderPath) {
                        zipFolder.file(item.name, content, { compression: 'STORE' });
                    } else {
                        zipFolder.file(item.name, content, { compression: 'DEFLATE' });
                    }
                }
            }
        }

        await addDirectoryToZip(folderPath, zip);

        // Generate the zip buffer
        const content = await zip.generateAsync({ 
            type: 'nodebuffer',
            compression: 'DEFLATE',
            compressionOptions: {
                level: 9
            }
        });

        // Ensure output directory exists
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        
        // Write the rebuilt EPUB file
        await fs.writeFile(outputPath, content);
        console.log(`Successfully rebuilt EPUB to: ${outputPath}`);
        
        return outputPath;

    } catch (error) {
        console.error('Error rebuilding EPUB:', error);
        throw error;
    }
}

module.exports = {
    extractEpub,
    rebuildEpub
};
