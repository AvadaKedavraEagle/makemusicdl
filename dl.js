// ==UserScript==
// @name         MakeMusic MusicXML Auto Downloader (JSON Source)
// @namespace    http://tampermonkey.net/
// @version      1.4
// @description  Fetches score and instrument details directly from the bundle JSON referenced in the URL for accurate filename generation.
// @author       Gemini
// @match        https://*.makemusic.com/*
// @grant        GM_xmlhttpRequest
// @connect      *
// @run-at       document-start
// ==/UserScript==

(function() {
    'use strict';

    let scoreTitle = 'score'; // Default name
    let instrumentName = 'part'; // Default instrument/part name
    let detailsPromise = null; // Promise to track the asynchronous fetch of JSON details

    // --- Helper Functions ---

    // Extracts the bundle JSON URL from the main page's window.location.search
    function getJsonUrl() {
        const urlParams = new URLSearchParams(window.location.search);
        const bundleUrlParam = urlParams.get('bundle');

        // This is the direct JSON link we need to fetch
        return bundleUrlParam;
    }

    // Sanitizes text to be safe for filenames and replaces spaces with hyphens
    function sanitizeText(text) {
        return text
            .replace(/[\/\\:*?"<>|]/g, '_') // Replace illegal file characters
            .replace(/\s+/g, ' ') // Collapse multiple spaces
            .replace(/[^\w\s-]/g, '') // Remove most non-alphanumeric/non-space characters
            .trim()
            .replace(/ /g, '-'); // Replace spaces with hyphens
    }

    // Parses the fetched JSON data to extract the title and instrument name
    function parseJsonData(data) {
        let title = 'score';
        let instrument = 'part';

        // 1. Score Title (retrieved from the 'movements' object in the 'included' array)
        if (data.data && data.data.relationships && data.data.relationships.movements && data.included) {
            const movementId = data.data.relationships.movements.data[0].id;
            const movement = data.included.find(item => item.type === 'movements' && item.id === movementId);
            if (movement && movement.attributes && movement.attributes.title) {
                 title = sanitizeText(movement.attributes.title).substring(0, 100);
            }
        }

        // 2. Instrument Name (retrieved from the 'bundles-instruments' object in the 'included' array)
        if (data.included) {
            const bundleInstrument = data.included.find(item => item.type === 'bundles-instruments');
            if (bundleInstrument && bundleInstrument.attributes && bundleInstrument.attributes['instrument-display-name']) {
                instrument = sanitizeText(bundleInstrument.attributes['instrument-display-name']).substring(0, 50);
            }
        }

        console.log(`[MakeMusic Downloader] Parsed Details: Title=${title}, Instrument=${instrument}`);
        return { title, instrument };
    }

    // --- Core Asynchronous Logic ---

    // Fetches the JSON file and updates the global score details
    function fetchScoreDetailsFromJSON() {
        if (detailsPromise) return detailsPromise;

        const jsonUrl = getJsonUrl();
        if (!jsonUrl) {
            console.error("[MakeMusic Downloader] Could not find 'bundle' parameter in URL.");
            return Promise.resolve(); // Resolve immediately with defaults
        }

        detailsPromise = new Promise((resolve) => {
            console.log(`[MakeMusic Downloader] Fetching score details from: ${jsonUrl}`);
            GM_xmlhttpRequest({
                method: "GET",
                url: jsonUrl,
                onload: function(response) {
                    if (response.status === 200) {
                        try {
                            const data = JSON.parse(response.responseText);
                            const details = parseJsonData(data);
                            // Update globals with sanitized data
                            scoreTitle = details.title;
                            instrumentName = details.instrument;
                            resolve();
                        } catch (e) {
                            console.error("[MakeMusic Downloader] Error parsing JSON:", e);
                            resolve(); // Resolve to allow download to proceed with defaults
                        }
                    } else {
                        console.error(`[MakeMusic Downloader] Failed to fetch JSON. Status: ${response.status}`);
                        resolve(); // Resolve to allow download to proceed with defaults
                    }
                },
                onerror: function(error) {
                    console.error("[MakeMusic Downloader] Network error fetching JSON:", error);
                    resolve(); // Resolve to allow download to proceed with defaults
                }
            });
        });

        return detailsPromise;
    }

    // Starts the details fetching process immediately when the script runs
    fetchScoreDetailsFromJSON();


    // --- Download Trigger and Execution ---

    function showNotification(message) {
        let notification = document.getElementById('musicxml-notification');
        if (!notification) {
            notification = document.createElement('div');
            notification.id = 'musicxml-notification';
            notification.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                background-color: #4CAF50;
                color: white;
                padding: 10px 20px;
                border-radius: 8px;
                box-shadow: 0 4px 6px rgba(0,0,0,0.1);
                z-index: 10000;
                font-family: 'Inter', sans-serif;
                opacity: 0;
                transition: opacity 0.5s;
            `;
            document.body.appendChild(notification);
        }
        notification.textContent = message;
        notification.style.opacity = '1';
        setTimeout(() => {
            notification.style.opacity = '0';
        }, 5000);
    }

    function downloadFile(url, fileName) {
        GM_xmlhttpRequest({
            method: "GET",
            url: url,
            responseType: "arraybuffer",
            onload: function(response) {
                if (response.status === 200) {
                    const data = response.response;
                    const blob = new Blob([data], { type: 'application/vnd.recordare.musicxml' });
                    const blobUrl = window.URL.createObjectURL(blob);

                    const a = document.createElement('a');
                    a.href = blobUrl;
                    a.download = fileName;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);

                    window.URL.revokeObjectURL(blobUrl);
                    console.log(`[MakeMusic Downloader] Successfully downloaded: ${fileName}`);
                    showNotification(`MusicXML Score Downloaded: ${fileName}`);
                } else {
                    console.error(`[MakeMusic Downloader] Failed to fetch MusicXML. Status: ${response.status}`);
                    showNotification(`Download Failed (Status: ${response.status}). Link may have expired.`);
                }
            },
            onerror: function(error) {
                console.error("[MakeMusic Downloader] Network error:", error);
                showNotification("Download Failed: Network Error.");
            }
        });
    }


    async function handleMusicXmlRequest(resource) {
        // Await the details promise to ensure the scoreTitle and instrumentName globals are updated
        await detailsPromise;

        // 1. Extract the original file number (e.g., '1239035' from '1239035-1.MUSXML')
        const urlParts = resource.split('/');
        const originalFileNameWithExtension = urlParts[urlParts.length - 1].split('?')[0];
        const originalFileNumber = originalFileNameWithExtension.split('-')[0];

        // 2. Construct the final filename: Title-Instrument_ScoreNumber.musicxml
        // Names are already sanitized and hyphenated
        const finalFileName = `${scoreTitle}-${instrumentName}_${originalFileNumber}.musicxml`;
        console.log(`[MakeMusic Downloader] Final Filename: ${finalFileName}`);

        // Trigger the download immediately
        downloadFile(resource, finalFileName);
    }

    // --- Intercept Network Requests ---

    // 1. Intercept `fetch` calls (modern browser API)
    const originalFetch = window.fetch;
    window.fetch = async function(resource, options) {
        if (typeof resource === 'string' && resource.includes('.MUSXML?X-Amz')) {
            console.log(`[MakeMusic Downloader] Intercepted fetch for MusicXML: ${resource}`);
            handleMusicXmlRequest(resource);
        }
        return originalFetch.apply(this, arguments);
    };

    // 2. Intercept `XMLHttpRequest` calls (older/alternative API)
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
        if (typeof url === 'string' && url.includes('.MUSXML?X-Amz')) {
            console.log(`[MakeMusic Downloader] Intercepted XHR for MusicXML: ${url}`);
            setTimeout(() => handleMusicXmlRequest(url), 10);
        }

        return originalOpen.apply(this, arguments);
    };

})();
