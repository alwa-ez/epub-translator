document.getElementById('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const fileInput = document.getElementById('epubFile');
    const statusDiv = document.getElementById('status');
    const submitBtn = document.getElementById('submitBtn');
    const downloadContainer = document.getElementById('downloadContainer');
    const downloadLink = document.getElementById('downloadLink');
    
    const progressContainer = document.getElementById('progressContainer');
    const progressBar = document.getElementById('progressBar');
    const progressStatus = document.getElementById('progressStatus');
    const progressPercent = document.getElementById('progressPercent');
    
    const targetLangSelect = document.getElementById('targetLang');
    const selectedLanguage = targetLangSelect.value;
    const targetLangText = targetLangSelect.options[targetLangSelect.selectedIndex].text;
    
    const file = fileInput.files[0];

    if (!file) {
        statusDiv.textContent = 'Please select a file.';
        statusDiv.style.color = 'red';
        return;
    }

    const formData = new FormData();
    formData.append('epubFile', file);
    formData.append('targetLang', selectedLanguage);

    // Reset UI
    statusDiv.textContent = '';
    downloadContainer.style.display = 'none';
    progressContainer.style.display = 'block';
    
    // Disable button to prevent multiple submissions
    submitBtn.disabled = true;
    submitBtn.style.opacity = '0.6';
    submitBtn.style.cursor = 'not-allowed';
    
    progressBar.style.width = '0%';
    progressPercent.textContent = '0%';
    progressStatus.textContent = `Uploading (Target: ${targetLangText})...`;

    // Generate unique job ID for polling
    const jobId = Date.now().toString();
    
    // Polling function for status
    const pollInterval = setInterval(async () => {
        try {
            const res = await fetch(`/status/${jobId}`);
            const data = await res.json();
            
            if (data.status !== 'Unknown') {
                progressStatus.textContent = data.status + '...';
                progressBar.style.width = `${data.percent}%`;
                progressPercent.textContent = `${data.percent}%`;
                
                if (data.status === 'Completed' || data.status === 'Error') {
                    if (data.status === 'Error' && data.error) {
                        statusDiv.textContent = `Failed: ${data.error}`;
                        statusDiv.style.color = 'red';
                    }
                    clearInterval(pollInterval);
                }
            }
        } catch (err) {
            console.error('Polling error:', err);
        }
    }, 1000);

    try {
        const response = await fetch(`/upload?jobId=${jobId}`, {
            method: 'POST',
            body: formData
        });

        const result = await response.json();
        clearInterval(pollInterval); // Stop polling when fetch returns

        if (response.ok) {
            progressBar.style.width = '100%';
            progressPercent.textContent = '100%';
            progressStatus.textContent = 'Completed!';
            statusDiv.innerHTML = `Translation successful!`;
            statusDiv.style.color = 'green';
            
            downloadLink.href = `/download/${result.downloadUrl}`;
            downloadLink.download = result.filename;
            downloadContainer.style.display = 'block';
        } else {
            progressStatus.textContent = 'Error';
            statusDiv.textContent = `Failed: ${result.error || 'Unknown error'}`;
            statusDiv.style.color = 'red';
        }
    } catch (error) {
        console.error('Error:', error);
        clearInterval(pollInterval);
        progressStatus.textContent = 'Error';
        statusDiv.textContent = 'An error occurred during translation.';
        statusDiv.style.color = 'red';
    } finally {
        // Re-enable button
        submitBtn.disabled = false;
        submitBtn.style.opacity = '1';
        submitBtn.style.cursor = 'pointer';
    }
});
