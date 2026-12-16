"use strict";
const fs = require('fs');
const readline = require('readline');
const chalk = require('chalk');
const crypto = require('crypto');

// Generate a cryptographically secure random secret
function generateRandomCode() {
  return crypto.randomBytes(32).toString('hex');
}

// Add this function to handle the setup command
function setupLapsus() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.log(chalk.green('\nWelcome to Lapsus Client Setup\n'));

  // Load current settings
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync('./settings.json', 'utf8'));
  } catch (err) {
    console.error(chalk.red('Error reading settings.json:'), err);
    process.exit(1);
  }

  // Generate independent cryptographically secure secrets
  settings.website.secret = generateRandomCode();
  settings.api.client.api = settings.api.client.api || {};
  settings.api.client.api.code = generateRandomCode();

  // Ask for host name
  rl.question(chalk.blue('Enter the host name (e.g., "Lapsus Client"): '), (name) => {
    settings.name = name || 'Lapsus Client';

    // Ask for Pterodactyl domain
    rl.question(chalk.blue('Enter Pterodactyl domain (e.g., "https://panel.example.com"): '), (domain) => {
      settings.pterodactyl.domain = domain || 'https://panel.example.com';

      // Ask for Pterodactyl API key
      rl.question(chalk.blue('Enter Pterodactyl API key: '), (key) => {
        settings.pterodactyl.key = key || 'ptla_';

        // Ask for Pterodactyl account key
        rl.question(chalk.blue('Enter Pterodactyl account key: '), (accountKey) => {
          settings.pterodactyl.account_key = accountKey || 'ptlc_';

          // Ask for Adsterra publisher ID
          rl.question(chalk.blue('Enter Adsterra Publisher ID (optional): '), (publisherId) => {
            settings.api.adsterra.publisher_id = publisherId || 'your_publisher_id_here';

            // Ask for Adsterra banner zone ID
            rl.question(chalk.blue('Enter Adsterra Banner Zone ID (optional): '), (bannerZoneId) => {
              settings.api.adsterra.banner_zone_id = bannerZoneId || 'your_banner_zone_id';

              // Ask for telemetry preference
              rl.question(chalk.blue('Enable telemetry? (y/n): '), (telemetryAnswer) => {
                settings.telemetry = telemetryAnswer.toLowerCase() === 'y';

                // Ask for auto-update preference
                rl.question(chalk.blue('Enable auto updates? (y/n): '), (updateAnswer) => {
                  settings.auto_update = updateAnswer.toLowerCase() === 'y';

                  // Save all changes to settings.json
                  fs.writeFileSync('./settings.json', JSON.stringify(settings, null, 2), 'utf8');

                  console.log(chalk.green('\nSetup completed successfully!'));
                  console.log(chalk.gray('\nThanks for using Lapsus Client'));
                  console.log(chalk.gray('* Leave a like on the repository\n'));
                  
                  rl.close();
                  process.exit(0);
                });
              });
            });
          });
        });
      });
    });
  });
}

module.exports = setupLapsus;
