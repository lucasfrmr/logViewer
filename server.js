const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;

// Set EJS as template engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Serve static files
app.use(express.static('public'));

// Function to parse log entries
function parseLogLine(line) {
  if (!line.trim()) return null;
  
  const parts = line.split(' ');
  if (parts.length < 3) return null;
  
  const timestamp = parts[0];
  const source = parts[1];
  // Keep the complete message including interface names and full context
  const message = parts.slice(2).join(' ');
  
  // Extract IP addresses from message
  const ipRegex = /(?:^|\s)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\s|$)/g;
  const ips = [];
  let match;
  while ((match = ipRegex.exec(message)) !== null) {
    // Filter out the source IP and common network addresses
    if (match[1] !== source && !match[1].startsWith('255.') && !match[1].startsWith('0.')) {
      ips.push(match[1]);
    }
  }
  const clientIP = ips[0] || '';
  
  // Extract device name (usually the last part of DHCP messages or after device identifiers)
  let deviceName = '';
  
  // For DHCP messages, device name is typically at the end
  if (message.includes('DHCP')) {
    const dhcpParts = message.split(' ');
    // Device name is usually the last part after MAC address
    if (dhcpParts.length > 3) {
      const lastPart = dhcpParts[dhcpParts.length - 1];
      // Check if it looks like a device name (not an IP, MAC, or technical term)
      if (lastPart && !lastPart.includes(':') && !lastPart.includes('.') && 
          !lastPart.includes('(') && !lastPart.includes(')') && 
          lastPart.length > 2) {
        deviceName = lastPart;
      }
    }
  }
  
  // For WiFi messages, look for device identifiers
  if (message.includes('STA') || message.includes('AP-STA')) {
    // Look for patterns like "STA xx:xx:xx:xx:xx:xx" followed by device info
    const staParts = message.split(' ');
    for (let i = 0; i < staParts.length - 1; i++) {
      if (staParts[i] === 'STA' && staParts[i + 1] && staParts[i + 1].includes(':')) {
        // Device name might be in the following parts
        for (let j = i + 2; j < staParts.length; j++) {
          const part = staParts[j];
          if (part && !part.includes(':') && !part.includes('(') && 
              !part.includes(')') && part.length > 2 && 
              !['IEEE', 'WPA', 'RADIUS', 'RSN', 'EAPOL'].includes(part)) {
            deviceName = part;
            break;
          }
        }
        break;
      }
    }
  }
  
  // Determine log type
  let logType = 'other';
  if (message.includes('DHCP')) {
    logType = 'dhcp';
  } else if (message.includes('STA') || message.includes('IEEE 802.11') || 
             message.includes('WPA') || message.includes('EAPOL') || 
             message.includes('associated') || message.includes('authenticated')) {
    logType = 'wifi';
  } else if (message.includes('scanning') || message.includes('scan')) {
    logType = 'scan';
  }
  
  return {
    timestamp,
    source,
    message,
    logType,
    clientIP,
    deviceName
  };
}

// Function to read and parse the log file
function readLogFile() {
  try {
    const logPath = path.join(__dirname, 'alta.log');
    const data = fs.readFileSync(logPath, 'utf8');
    const lines = data.split('\n');
    
    const logs = lines
      .map(parseLogLine)
      .filter(log => log !== null);
    
    return logs;
  } catch (error) {
    console.error('Error reading log file:', error);
    return [];
  }
}

// Routes
app.get('/', (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const perPage = parseInt(req.query.perPage) || 50;
  const search = req.query.search || '';
  const sortBy = req.query.sortBy || 'timestamp';
  const sortOrder = req.query.sortOrder || 'desc';
  const typeFilter = req.query.type || '';
  
  let logs = readLogFile();
  
  // Filter by type if specified
  if (typeFilter) {
    logs = logs.filter(log => log.logType === typeFilter);
  }
  
  // Filter logs if search query provided
  if (search) {
    logs = logs.filter(log => 
      log.message.toLowerCase().includes(search.toLowerCase()) ||
      log.source.toLowerCase().includes(search.toLowerCase()) ||
      log.logType.toLowerCase().includes(search.toLowerCase()) ||
      log.clientIP.toLowerCase().includes(search.toLowerCase()) ||
      log.deviceName.toLowerCase().includes(search.toLowerCase())
    );
  }
  
  // Sort logs
  logs.sort((a, b) => {
    let comparison = 0;
    
    switch(sortBy) {
      case 'timestamp':
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
        break;
      case 'source':
        comparison = a.source.localeCompare(b.source);
        break;
      case 'clientIP':
        comparison = a.clientIP.localeCompare(b.clientIP);
        break;
      case 'deviceName':
        comparison = a.deviceName.localeCompare(b.deviceName);
        break;
      case 'message':
        comparison = a.message.localeCompare(b.message);
        break;
      case 'logType':
        comparison = a.logType.localeCompare(b.logType);
        break;
      default:
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
    }
    
    return sortOrder === 'desc' ? -comparison : comparison;
  });
  
  // Pagination
  const totalLogs = logs.length;
  const totalPages = Math.ceil(totalLogs / perPage);
  const startIndex = (page - 1) * perPage;
  const endIndex = startIndex + perPage;
  const paginatedLogs = logs.slice(startIndex, endIndex);
  
  res.render('index', {
    logs: paginatedLogs,
    currentPage: page,
    totalPages,
    totalLogs,
    perPage,
    search,
    sortBy,
    sortOrder,
    typeFilter,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1
  });
});

// API endpoint for JSON data
app.get('/api/logs', (req, res) => {
  const search = req.query.search || '';
  const typeFilter = req.query.type || '';
  const sortBy = req.query.sortBy || 'timestamp';
  const sortOrder = req.query.sortOrder || 'desc';
  
  let logs = readLogFile();
  
  // Filter by type if specified
  if (typeFilter) {
    logs = logs.filter(log => log.logType === typeFilter);
  }
  
  // Filter logs if search query provided
  if (search) {
    logs = logs.filter(log => 
      log.message.toLowerCase().includes(search.toLowerCase()) ||
      log.source.toLowerCase().includes(search.toLowerCase()) ||
      log.logType.toLowerCase().includes(search.toLowerCase()) ||
      log.clientIP.toLowerCase().includes(search.toLowerCase()) ||
      log.deviceName.toLowerCase().includes(search.toLowerCase())
    );
  }
  
  // Sort logs
  logs.sort((a, b) => {
    let comparison = 0;
    
    switch(sortBy) {
      case 'timestamp':
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
        break;
      case 'source':
        comparison = a.source.localeCompare(b.source);
        break;
      case 'clientIP':
        comparison = a.clientIP.localeCompare(b.clientIP);
        break;
      case 'deviceName':
        comparison = a.deviceName.localeCompare(b.deviceName);
        break;
      case 'message':
        comparison = a.message.localeCompare(b.message);
        break;
      case 'logType':
        comparison = a.logType.localeCompare(b.logType);
        break;
      default:
        comparison = new Date(a.timestamp) - new Date(b.timestamp);
    }
    
    return sortOrder === 'desc' ? -comparison : comparison;
  });
  
  res.json({
    logs: logs,
    total: logs.length
  });
});

app.listen(PORT, () => {
  console.log(`Log viewer running on http://localhost:${PORT}`);
});
