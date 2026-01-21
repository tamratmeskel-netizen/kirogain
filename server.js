const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 3000;

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Movie scraper endpoint
app.get('/movie/:tmdb_id', async (req, res) => {
  const { tmdb_id } = req.params;
  
  try {
    const result = await scrapeM3U8(`https://fmovies4u.com/embed/movie/${tmdb_id}`);
    res.json(result);
  } catch (error) {
    console.error('Movie scraping error:', error);
    res.status(500).json({ found: false, error: 'Scraping failed' });
  }
});

// TV show scraper endpoint
app.get('/tv/:tmdb_id/:season/:episode', async (req, res) => {
  const { tmdb_id, season, episode } = req.params;
  
  try {
    const result = await scrapeM3U8(`https://fmovies4u.com/embed/tv/${tmdb_id}/${season}/${episode}`);
    res.json(result);
  } catch (error) {
    console.error('TV scraping error:', error);
    res.status(500).json({ found: false, error: 'Scraping failed' });
  }
});

async function scrapeM3U8(url) {
  let browser;
  let page;
  
  try {
    // Enhanced browser launch for cloud servers (Render.com compatible)
    browser = await chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-web-security',
        '--disable-features=VizDisplayCompositor',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-field-trial-config',
        '--disable-back-forward-cache',
        '--disable-ipc-flooding-protection',
        '--single-process'
      ]
    });

    page = await browser.newPage();
    
    // Set a realistic user agent for cloud servers
    await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    // Block unnecessary resources for speed
    await page.route('**/*', (route) => {
      const request = route.request();
      const resourceType = request.resourceType();
      const requestUrl = request.url().toLowerCase();
      
      // Block images, fonts, stylesheets, media
      if (['image', 'font', 'stylesheet', 'media'].includes(resourceType)) {
        return route.abort();
      }
      
      // Block specific file extensions
      if (requestUrl.match(/\.(gif|png|jpg|jpeg|svg|webp|ico|woff|woff2|ttf|eot)(\?|$)/)) {
        return route.abort();
      }
      
      // Block analytics, ads, tracking
      if (requestUrl.match(/(analytics|googletagmanager|facebook|twitter|doubleclick|adsystem|googlesyndication)/)) {
        return route.abort();
      }
      
      // Continue with all other requests (including XHR, fetch, websocket, script)
      route.continue();
    });
    
    // Set up network request listener with better error handling
    const m3u8Data = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timeout: No m3u8 found within 20 seconds'));
      }, 20000);

      let resolved = false;

      page.on('request', (request) => {
        if (resolved) return;
        
        const requestUrl = request.url();
        
        if (requestUrl.includes('.m3u8')) {
          resolved = true;
          clearTimeout(timeout);
          
          const headers = {
            referer: request.headers()['referer'] || url,
            origin: new URL(url).origin,
            'user-agent': request.headers()['user-agent'] || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          };

          // Immediately close browser once m3u8 is found
          setImmediate(async () => {
            try {
              await browser.close();
            } catch (e) {
              console.log('Browser already closed');
            }
          });
          
          resolve({
            found: true,
            streams: [{
              url: requestUrl,
              headers: headers
            }]
          });
        }
      });

      // Enhanced error handling for navigation
      page.goto(url, { 
        waitUntil: 'domcontentloaded',
        timeout: 15000 
      }).catch((navError) => {
        if (!resolved) {
          clearTimeout(timeout);
          reject(new Error(`Navigation failed: ${navError.message}`));
        }
      });
    });

    return m3u8Data;
    
  } catch (error) {
    console.error('Scraping error:', error);
    
    // Enhanced error logging for debugging cloud issues
    if (error.message.includes('Target page, context or browser has been closed')) {
      console.error('Browser was closed unexpectedly - this may indicate memory issues');
    } else if (error.message.includes('Navigation timeout')) {
      console.error('Navigation timeout - target site may be slow or blocking requests');
    } else if (error.message.includes('net::ERR_')) {
      console.error('Network error - connectivity issues or site blocking');
    }
    
    return { found: false, error: error.message };
  } finally {
    if (browser) {
      try {
        if (!browser.isConnected()) {
          console.log('Browser already disconnected');
        } else {
          await browser.close();
        }
      } catch (closeError) {
        console.log('Error closing browser:', closeError.message);
      }
    }
  }
}

// Enhanced error handling and logging
app.use((err, req, res, next) => {
  console.error('Express error:', err);
  res.status(500).json({ found: false, error: 'Internal server error' });
});

// Graceful shutdown handling
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  process.exit(0);
});

app.listen(PORT, () => {
  console.log(`M3U8 scraper server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`Platform: ${process.platform}`);
});