/* ============================================================
   SCRAMBLE — cities.js
   Playable places. Add a region by adding a top-level key:
   { "Region": { "Area": ["City", ...] } }
   ============================================================ */

// Structure: { "Region Label": { "Area Label": ["City", ...] } }
const GEO_DB = {
    "United States": {
        "Alabama":        ["Birmingham","Montgomery","Mobile","Huntsville","Tuscaloosa","Hoover","Dothan","Auburn","Decatur","Madison"],
        "Alaska":         ["Anchorage","Fairbanks","Juneau","Sitka","Ketchikan"],
        "Arizona":        ["Phoenix","Tucson","Mesa","Chandler","Scottsdale","Gilbert","Glendale","Tempe","Peoria","Surprise","Yuma","Avondale","Goodyear","Flagstaff","Buckeye"],
        "Arkansas":       ["Little Rock","Fort Smith","Fayetteville","Springdale","Jonesboro","North Little Rock","Conway","Rogers","Pine Bluff","Bentonville"],
        "California":     ["Chico","Los Angeles","San Diego","San Jose","San Francisco","Fresno","Sacramento","Long Beach","Oakland","Bakersfield","Anaheim","Riverside","Santa Ana","Stockton","Irvine","Chula Vista","Fremont","San Bernardino","Modesto","Fontana","Oxnard","Moreno Valley","Huntington Beach","Glendale","Santa Clarita","Garden Grove","Oceanside","Rancho Cucamonga","Santa Rosa","Ontario","Lancaster","Elk Grove","Corona","Palmdale","Salinas","Pomona","Hayward","Escondido","Torrance","Sunnyvale","Orange","Fullerton","Pasadena","Thousand Oaks","Visalia","Simi Valley","Concord","Roseville","Victorville","Santa Clara","Vallejo"],
        "Colorado":       ["Denver","Colorado Springs","Aurora","Fort Collins","Lakewood","Thornton","Arvada","Westminster","Pueblo","Centennial","Boulder","Greeley","Longmont","Loveland","Grand Junction"],
        "Connecticut":    ["Bridgeport","Stamford","New Haven","Hartford","Waterbury","Norwalk","Danbury","New Britain","Bristol","Meriden"],
        "Delaware":       ["Wilmington","Dover","Newark","Middletown","Smyrna"],
        "Florida":        ["Jacksonville","Miami","Tampa","Orlando","St. Petersburg","Hialeah","Tallahassee","Fort Lauderdale","Port St. Lucie","Cape Coral","Pembroke Pines","Hollywood","Miramar","Gainesville","Coral Springs","Miami Gardens","Clearwater","Palm Bay","Pompano Beach","West Palm Beach","Lakeland","Davie","Boca Raton","Sunrise","Plantation","Miami Beach","Largo","Deerfield Beach","Palm Coast","Melbourne","Boynton Beach","Lauderhill","Weston","Fort Myers","Kissimmee","Homestead","Tamarac","Delray Beach","Daytona Beach","North Miami"],
        "Georgia":        ["Atlanta","Augusta","Columbus","Macon","Savannah","Athens","Sandy Springs","Roswell","Johns Creek","Albany","Warner Robins","Alpharetta","Marietta","Valdosta","Smyrna"],
        "Hawaii":         ["Honolulu","Hilo","Kailua","Kapolei","Kaneohe","Waipahu","Pearl City","Waimalu"],
        "Idaho":          ["Boise","Meridian","Nampa","Idaho Falls","Pocatello","Caldwell","Coeur d'Alene","Twin Falls"],
        "Illinois":       ["Chicago","Aurora","Joliet","Naperville","Rockford","Springfield","Elgin","Peoria","Champaign","Waukegan","Cicero","Bloomington","Arlington Heights","Evanston","Decatur","Schaumburg","Bolingbrook","Palatine","Skokie","Des Plaines","Orland Park","Tinley Park","Oak Lawn","Berwyn","Mount Prospect"],
        "Indiana":        ["Indianapolis","Fort Wayne","Evansville","South Bend","Carmel","Fishers","Bloomington","Hammond","Gary","Muncie","Lafayette","Terre Haute","Kokomo","Anderson","Noblesville"],
        "Iowa":           ["Des Moines","Cedar Rapids","Davenport","Sioux City","Iowa City","Waterloo","Council Bluffs","Ames","West Des Moines","Dubuque"],
        "Kansas":         ["Wichita","Overland Park","Kansas City","Olathe","Topeka","Lawrence","Shawnee","Manhattan","Lenexa","Salina"],
        "Kentucky":       ["Louisville","Lexington","Bowling Green","Owensboro","Covington","Richmond","Georgetown","Florence","Hopkinsville","Nicholasville"],
        "Louisiana":      ["New Orleans","Baton Rouge","Shreveport","Lafayette","Lake Charles","Kenner","Bossier City","Monroe","Alexandria","Houma"],
        "Maine":          ["Portland","Lewiston","Bangor","South Portland","Auburn","Biddeford","Sanford","Augusta"],
        "Maryland":       ["Baltimore","Frederick","Rockville","Gaithersburg","Bowie","Annapolis","Hagerstown","College Park","Salisbury","Laurel"],
        "Massachusetts":  ["Boston","Worcester","Springfield","Cambridge","Lowell","Brockton","Quincy","Lynn","New Bedford","Fall River","Newton","Somerville","Lawrence","Framingham","Haverhill","Waltham","Malden","Brookline","Plymouth","Medford"],
        "Michigan":       ["Detroit","Grand Rapids","Warren","Sterling Heights","Ann Arbor","Lansing","Flint","Dearborn","Livonia","Clinton Township","Canton","Westland","Troy","Farmington Hills","Macomb","Shelby","Kalamazoo","Wyoming","Southfield","Rochester Hills"],
        "Minnesota":      ["Minneapolis","St. Paul","Rochester","Duluth","Bloomington","Brooklyn Park","Plymouth","St. Cloud","Eagan","Woodbury","Maple Grove","Eden Prairie","Coon Rapids","Burnsville","Blaine"],
        "Mississippi":    ["Jackson","Gulfport","Southaven","Hattiesburg","Biloxi","Meridian","Tupelo","Greenville","Olive Branch","Horn Lake"],
        "Missouri":       ["Kansas City","St. Louis","Springfield","Columbia","Independence","Lee's Summit","O'Fallon","St. Joseph","St. Charles","St. Peters","Blue Springs","Florissant","Joplin","Chesterfield","Jefferson City"],
        "Montana":        ["Billings","Missoula","Great Falls","Bozeman","Butte","Helena","Kalispell"],
        "Nebraska":       ["Omaha","Lincoln","Bellevue","Grand Island","Kearney","Fremont","Hastings","Norfolk"],
        "Nevada":         ["Las Vegas","Henderson","Reno","North Las Vegas","Sparks","Carson City","Fernley"],
        "New Hampshire":  ["Manchester","Nashua","Concord","Derry","Rochester","Salem","Dover","Merrimack"],
        "New Jersey":     ["Newark","Jersey City","Paterson","Elizabeth","Edison","Woodbridge","Lakewood","Toms River","Hamilton","Trenton","Clifton","Camden","Brick","Cherry Hill","Passaic","Union City","Old Bridge","Gloucester","East Orange","Bayonne","Franklin","North Bergen","Vineland","Union","Piscataway"],
        "New Mexico":     ["Albuquerque","Las Cruces","Rio Rancho","Santa Fe","Roswell","Farmington","Clovis","Hobbs"],
        "New York":       ["New York City","Buffalo","Rochester","Yonkers","Syracuse","Albany","New Rochelle","Mount Vernon","Schenectady","Utica","White Plains","Hempstead","Troy","Niagara Falls","Binghamton","Freeport","Valley Stream","Long Beach","Spring Valley","Poughkeepsie","Ithaca","Elmira","Tonawanda","Jamestown","Newburgh"],
        "North Carolina": ["Charlotte","Raleigh","Greensboro","Durham","Winston-Salem","Fayetteville","Cary","Wilmington","High Point","Concord","Greenville","Asheville","Gastonia","Jacksonville","Chapel Hill","Rocky Mount","Burlington","Wilson","Huntersville","Kannapolis"],
        "North Dakota":   ["Fargo","Bismarck","Grand Forks","Minot","West Fargo"],
        "Ohio":           ["Columbus","Cleveland","Cincinnati","Toledo","Akron","Dayton","Parma","Canton","Youngstown","Lorain","Hamilton","Springfield","Kettering","Elyria","Lakewood","Cuyahoga Falls","Euclid","Middletown","Newark","Mansfield","Mentor","Beavercreek","Cleveland Heights","Strongsville","Dublin"],
        "Oklahoma":       ["Oklahoma City","Tulsa","Norman","Broken Arrow","Lawton","Edmond","Moore","Midwest City","Enid","Stillwater"],
        "Oregon":         ["Portland","Salem","Eugene","Gresham","Hillsboro","Beaverton","Bend","Medford","Springfield","Corvallis","Albany","Tigard","Lake Oswego","Keizer"],
        "Pennsylvania":   ["Philadelphia","Pittsburgh","Allentown","Erie","Reading","Scranton","Bethlehem","Lancaster","Harrisburg","Altoona","York","State College","Wilkes-Barre","Chester","Williamsport","Easton","Lebanon","Hazleton","New Castle","Johnstown"],
        "Rhode Island":   ["Providence","Warwick","Cranston","Pawtucket","East Providence","Woonsocket","Coventry","Cumberland"],
        "South Carolina": ["Columbia","Charleston","North Charleston","Mount Pleasant","Rock Hill","Greenville","Summerville","Sumter","Goose Creek","Hilton Head Island","Florence","Spartanburg","Myrtle Beach","Aiken"],
        "South Dakota":   ["Sioux Falls","Rapid City","Aberdeen","Brookings","Watertown"],
        "Tennessee":      ["Nashville","Memphis","Knoxville","Chattanooga","Clarksville","Murfreesboro","Franklin","Jackson","Johnson City","Bartlett","Hendersonville","Kingsport","Collierville","Smyrna","Cleveland"],
        "Texas":          ["Houston","San Antonio","Dallas","Austin","Fort Worth","El Paso","Arlington","Corpus Christi","Plano","Laredo","Lubbock","Garland","Irving","Amarillo","Grand Prairie","Brownsville","McKinney","Frisco","Pasadena","Mesquite","Killeen","McAllen","Waco","Carrollton","Denton","Midland","Abilene","Beaumont","Round Rock","Odessa","Wichita Falls","Richardson","Lewisville","Tyler","College Station","Pearland","San Angelo","Allen","League City","Sugar Land","Longview","Edinburg","Mission","Bryan","Pharr","Temple","Missouri City","Flower Mound","Harlingen","North Richland Hills"],
        "Utah":           ["Salt Lake City","West Valley City","Provo","West Jordan","Orem","Sandy","Ogden","St. George","Layton","Taylorsville","South Jordan","Lehi","Logan","Murray","Draper"],
        "Vermont":        ["Burlington","South Burlington","Rutland","Essex","Colchester"],
        "Virginia":       ["Virginia Beach","Norfolk","Chesapeake","Richmond","Newport News","Alexandria","Hampton","Roanoke","Portsmouth","Suffolk","Lynchburg","Harrisonburg","Charlottesville","Danville","Blacksburg"],
        "Washington":     ["Seattle","Spokane","Tacoma","Vancouver","Bellevue","Kent","Everett","Renton","Yakima","Federal Way","Spokane Valley","Bellingham","Kennewick","Auburn","Pasco","Marysville","Lakewood","Redmond","Shoreline","Richland"],
        "West Virginia":  ["Charleston","Huntington","Morgantown","Parkersburg","Wheeling","Weirton"],
        "Wisconsin":      ["Milwaukee","Madison","Green Bay","Kenosha","Racine","Appleton","Waukesha","Eau Claire","Oshkosh","Janesville","West Allis","La Crosse","Sheboygan","Wauwatosa","Fond du Lac"],
        "Wyoming":        ["Cheyenne","Casper","Laramie","Gillette","Rock Springs"]
    }
    // "United Kingdom": { "England": [...], "Scotland": [...] }
    // "Canada":         { "Ontario": [...], "British Columbia": [...] }
};
