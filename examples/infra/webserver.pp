class example (String $name) {  
  $page = @("END")
    Hello ${name}  


    Bye
    | END  



  $note = 'it runs
  over lines  


  here'


  case $facts['os']['name'] {
    /^(Debian|"x")$/: { notice('a') }  
    default:          { notice("don't know") }
  }
}


