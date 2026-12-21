## Unit Tests Coverage (Sprint 4)

File                         | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s               
-----------------------------|---------|----------|---------|---------|---------------------------------
All files                    |   94.36 |    90.48 |    93.8 |   94.52 |                                 
 config                      |   86.36 |     87.5 |      75 |   86.36 |                                 
  mailer.js                  |   86.36 |     87.5 |      75 |   86.36 | 41-44                           
 dao                         |   89.47 |    86.75 |   87.65 |   89.95 |                                 
  HikeDAO.js                 |     100 |      100 |     100 |     100 |                                 
  ReservationDAO.js          |    75.3 |    74.41 |   69.23 |   75.78 | 38-39,44-45,49-50,243,329-430   
  SlotDAO.js                 |     100 |     98.5 |     100 |     100 | 354                             
  TableDAO.js                |     100 |      100 |     100 |     100 |                                 
  UserDAO.js                 |   92.52 |    86.44 |     100 |   93.33 | 17,23,131,147,200,258,273       
  transaction.js             |     100 |      100 |     100 |     100 |                                 
 middlewares                 |     100 |      100 |     100 |     100 |                                 
  auth.js                    |     100 |      100 |     100 |     100 |                                 
  userRules.js               |     100 |      100 |     100 |     100 |                                 
  validateParams.js          |     100 |      100 |     100 |     100 |                                 
 routes                      |   96.04 |    91.03 |   98.86 |   95.96 |                                 
  auth.js                    |   98.48 |    95.45 |     100 |   98.48 | 117                             
  hikerSearch.js             |   86.36 |       60 |   85.71 |   83.33 | 42-43,63                        
  hikers.js                  |   91.66 |      100 |     100 |   91.66 | 36                              
  hikes.js                   |     100 |      100 |     100 |     100 |                                 
  reservations.js            |   92.73 |    89.11 |     100 |   92.57 | ...,147,154,245,253,265,269,277 
  slots.js                   |     100 |      100 |     100 |     100 |                                 
  tables.js                  |     100 |      100 |     100 |     100 |                                 
  warden.js                  |     100 |      100 |     100 |     100 |                                 
 services                    |   99.31 |    94.14 |     100 |   99.48 |                                 
  hutTime.js                 |     100 |      100 |     100 |     100 |                                 
  menuFormatter.js           |   97.65 |    95.55 |     100 |    98.3 | 119-120                         
  overdueHikeEmail.js        |     100 |    88.57 |     100 |     100 | 112-122,269                     
  overdueHikeWorker.js       |     100 |    88.23 |     100 |     100 | 84,164                          
  passwordGenerator.js       |     100 |      100 |     100 |     100 |                                 
  passwordRecovery.js        |     100 |      100 |     100 |     100 |                                 
  reservationConfirmation.js |     100 |    92.85 |     100 |     100 | 84                              
  reservationUpdate.js       |     100 |      100 |     100 |     100 |                                 
  tableAssignment.js         |     100 |      100 |     100 |     100 |                                 

Test Suites: 47 passed, 47 total

Tests:       877 passed, 877 total